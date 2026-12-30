// Living Room Cloud serves the dashboard and its API on this machine.
package main

import (
	"context"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"livingroom.cloud/server/internal/config"
	"livingroom.cloud/server/internal/httpapi"
	"livingroom.cloud/server/internal/system"
)

func main() {
	addrFlag := flag.String("addr", "", "listen address, overrides the config file")
	configFlag := flag.String("config", "", "server config file (default ./livingroomcloud.config, then ~/.livingroomcloud.config)")
	versionFlag := flag.Bool("version", false, "print the version and exit")
	flag.Parse()
	// The updater runs a downloaded server with this flag before it trusts it.
	if *versionFlag {
		fmt.Println(system.Version)
		return
	}

	configPath, err := config.Resolve(*configFlag)
	if err != nil {
		slog.Error("🏠 startup failed", "err", err)
		os.Exit(1)
	}
	var host config.Host
	if configPath != "" {
		host, err = config.Read(configPath)
		if err != nil {
			slog.Error("🏠 startup failed", "err", err)
			os.Exit(1)
		}
	}
	// The Wi-Fi supervisor starts before anything that can be slow. It is
	// what brings up the access point when no saved network can be joined.
	go system.WatchWifi(context.Background())

	layout := httpapi.ApplyHost(httpapi.DefaultLayout(), host)
	addr := httpapi.ListenAddr(*addrFlag, host.Listen)

	srv, err := httpapi.New(layout)
	if err != nil {
		slog.Error("🏠 startup failed", "err", err)
		os.Exit(1)
	}

	srv.Addr = addr

	httpServer := &http.Server{
		Addr:              addr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		// A phone that walks away leaves its connections open. Without this
		// they are kept until the phone comes back. There is no write
		// timeout on purpose: a movie is one response that lasts for hours.
		IdleTimeout: 2 * time.Minute,
	}

	errCh := make(chan error, 1)
	go func() {
		slog.Info("🏠 listening", "addr", addr, "config", configPath, "version", system.Version)
		fmt.Printf("Living Room Cloud  http://localhost%s\n", portSuffix(addr))
		if configPath != "" {
			fmt.Printf("  config             %s\n", configPath)
		} else {
			fmt.Printf("  config             not found\n")
			for _, candidate := range config.SearchPaths() {
				fmt.Printf("                       %s\n", candidate)
			}
		}
		fmt.Printf("  music              %s\n", layout.Music.Path)
		fmt.Printf("  videos             %s\n", layout.Videos.Path)
		fmt.Printf("  log                %s\n", srv.LogFile)
		if layout.Dashboard != "" {
			fmt.Printf("  dashboard          %s\n", layout.Dashboard)
		} else {
			fmt.Printf("  dashboard          not built\n")
		}
		errCh <- httpServer.ListenAndServe()
	}()

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGINT, syscall.SIGTERM)
	// "pnpm deploy" asks with this for what an update does by itself: stop,
	// and let systemd start the server that is installed now. The server's
	// own account may send it, so a deploy needs no root.
	again := make(chan os.Signal, 1)
	signal.Notify(again, syscall.SIGUSR1)
	restart := func(why string) {
		slog.Info(why)
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		_ = httpServer.Shutdown(ctx)
		cancel()
		srv.Close()
		os.Exit(httpapi.RestartExitCode)
	}
	select {
	case err := <-errCh:
		srv.Close()
		if err != nil && err != http.ErrServerClosed {
			slog.Error("🏠 server stopped", "err", err)
			os.Exit(1)
		}
	case s := <-sig:
		slog.Info("🏠 shutting down", "signal", s.String())
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = httpServer.Shutdown(ctx)
		srv.Close()
	case <-srv.RestartRequested():
		restart("🏠 restarting into the installed update")
	case <-again:
		restart("🏠 restarting into the server that was just installed")
	}
}

func portSuffix(addr string) string {
	if len(addr) > 0 && addr[0] == ':' {
		return addr
	}
	if addr == "" {
		return ":8080"
	}
	return addr
}
