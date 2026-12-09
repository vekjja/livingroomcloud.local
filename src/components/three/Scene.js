import React, { useEffect, useRef, useState } from "react";
import { Box } from "@mui/material";
import * as THREE from "three";

/**
 * Scene is a WebGL canvas that fills its box and follows its size. `setup`
 * builds what is in it, and has to be the same function from one render to
 * the next, or the scene is built again. It is given { scene, camera,
 * renderer, frame }, where frame asks for the next frame and draws nothing
 * once the scene has gone away. It may answer with a function that draws the
 * scene, which is called when the box changes size. Without WebGL the box
 * shows `fallback`.
 */
export default function Scene({ setup, fallback = null }) {
  const mountRef = useRef(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return undefined;
    let disposed = false;
    let request = null;

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    } catch {
      setFailed(true);
      return undefined;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    const canvas = renderer.domElement;
    canvas.style.display = "block";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    mount.appendChild(canvas);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(75, 1, 0.1, 1000);
    camera.position.z = 5;

    let draw = null;
    const fit = () => {
      const width = mount.clientWidth || 1;
      const height = mount.clientHeight || 1;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      // The canvas's own size is set above, so the box can still shrink.
      renderer.setSize(width, height, false);
      draw?.();
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(mount);

    draw =
      setup({
        scene,
        camera,
        renderer,
        frame: (next) => {
          if (!disposed) request = requestAnimationFrame(next);
        },
      }) || null;

    return () => {
      disposed = true;
      if (request !== null) cancelAnimationFrame(request);
      observer.disconnect();
      scene.traverse((object) => {
        if (!object.isMesh) return;
        object.geometry?.dispose();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) {
          for (const value of Object.values(material)) {
            if (value instanceof THREE.Texture) value.dispose();
          }
          material.dispose();
        }
      });
      scene.environment?.dispose();
      renderer.dispose();
      canvas.remove();
    };
  }, [setup]);

  if (failed) return fallback;
  return <Box ref={mountRef} sx={{ width: "100%", height: "100%" }} />;
}
