// The spinning cloud: the logo as a thick coin, with the couch cut out of it.
// It is the one on livingroom.cloud, in the colors of this dashboard's theme.
// It is still until it is touched. Angles are in turns, and speeds in turns a
// second: turning by time and not by frame keeps them the same on a 120 Hz
// screen.

import React, { useCallback, useRef } from "react";
import { Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { LOGO } from "../common/logoPaths";
import { coin } from "./coin";
import Scene from "./Scene";

// How it stands at rest: facing the page, and turned just enough to be seen to
// be thick.
const HOME = -0.055;
// Under the pointer it is soon at BRISK, and gains GAIN more every second it
// stays there, up to FASTEST. The coin is bright, and shows a face twice a
// turn: any faster and it would flash more than three times a second, which
// some people cannot look at.
const BRISK = 0.3;
const GAIN = 0.3;
const FASTEST = 1.5;
// What a click spins it up to.
const FLICK = 6;

// How quickly the speed follows, a second: under the pointer, for a click, and
// left alone, when it winds down over several seconds.
const SPIN_UP = 2.5;
const KICK = 5;
const WIND_DOWN = 0.6;
// Once it is down to SLOW it makes for HOME, so that it never stops edge on.
// Below NUDGED it had only just begun to turn, and may swing back.
const SLOW = 0.75;
const NUDGED = 0.35;

// The camera's angle, up and down. A narrow one from further away keeps the
// near edge from swelling as it comes round. `distance` is measured for the
// scene's own wide angle, so the camera steps back until as much fits.
const ANGLE = 34;
const WIDE = 75;
const half = (degrees) => Math.tan(THREE.MathUtils.degToRad(degrees / 2));

/**
 * Cloud fills its box, and is a button: a press spins it up, and it winds
 * down by itself. It only draws while it moves.
 * @param {Object} props
 * @param {number} [props.distance] - How far the camera stands. Nearer fills the box more.
 * @param {string} [props.label] - What the button is called.
 * @param {() => void} [props.onPress] - What a press does besides spinning it.
 * @param {React.ReactNode} [props.fallback] - What shows without WebGL.
 */
export default function Cloud({ distance = 3, label = "Spin the cloud", onPress, fallback = null }) {
  const color = useTheme().palette.primary.main;
  const touched = useRef(false);
  const flicked = useRef(false);
  // Starts it moving again after it has come to rest.
  const wake = useRef(() => {});

  const setup = useCallback(
    ({ scene, camera, renderer, frame }) => {
      const canvas = renderer.domElement;
      canvas.style.opacity = "0";
      canvas.style.transition = "opacity 700ms ease";

      // It leans back a little, to catch the light from above.
      const model = coin(LOGO, 4.2, color);
      const tilted = new THREE.Group();
      tilted.rotation.x = 0.1;
      tilted.add(model);
      scene.add(tilted);

      // Soft light from all around: a plain room with a few lamps.
      const room = new RoomEnvironment();
      const surroundings = new THREE.PMREMGenerator(renderer);
      scene.environment = surroundings.fromScene(room, 0.04).texture;
      scene.environmentIntensity = 0.5;
      surroundings.dispose();
      room.dispose();

      const light = new THREE.DirectionalLight(0xffffff, 1);
      light.position.set(-3, 6, 8);
      scene.add(light);
      const behind = new THREE.DirectionalLight(0xffffff, 0.7);
      behind.position.set(3, 4, -8);
      scene.add(behind);

      camera.fov = ANGLE;
      camera.updateProjectionMatrix();
      camera.position.set(0, 0, (distance * half(WIDE)) / half(ANGLE));
      camera.lookAt(0, 0, 0);

      // For somebody who has asked for less motion it does not turn at all.
      const still = window.matchMedia("(prefers-reduced-motion: reduce)");

      let at = HOME;
      let speed = 0;
      // Where it is on its way to, once it is slow, and how firmly.
      let landing = null;

      const land = (seconds) => {
        if (!landing) {
          let left = (((HOME - at) % 1) + 1) % 1;
          let pull = 3;
          if (speed > NUDGED) {
            // Carried on from its spin: on round to the front, and not much
            // more firmly than does not speed it up again.
            left += left < 0.15 ? 1 : 0;
            pull = THREE.MathUtils.clamp((2 * speed) / left, 1.5, pull);
          } else if (left > 0.5) {
            // It was only nudged, and swings back.
            left -= 1;
          }
          landing = { to: at + left, pull };
        }
        // A spring that comes to rest without swinging past.
        const { to, pull } = landing;
        const off = at - to;
        const carried = (speed + pull * off) * seconds;
        const fade = Math.exp(-pull * seconds);
        speed = (speed - pull * carried) * fade;
        at = to + (off + carried) * fade;
        if (Math.abs(at - to) < 0.0004 && Math.abs(speed) < 0.002) {
          at = HOME;
          speed = 0;
        }
      };

      const draw = () => {
        model.rotation.y = 2 * Math.PI * at;
        renderer.render(scene, camera);
      };
      let drawn = "";
      let last = performance.now();
      let running = false;
      const animate = (now) => {
        const seconds = Math.min(Math.max(now - last, 0) / 1000, 0.1);
        last = now;
        const toward = (wanted, rate) => {
          speed += (wanted - speed) * (1 - Math.exp(-seconds * rate));
        };
        const idle = !flicked.current && !touched.current;
        if (still.matches) {
          flicked.current = false;
          at = HOME;
          speed = 0;
        } else if (idle && (speed <= SLOW || landing)) {
          if (speed !== 0 || at !== HOME) land(seconds);
        } else {
          if (flicked.current) {
            // Aimed a little past it, so that it gets there.
            toward(FLICK * 1.1, KICK);
            speed = Math.min(speed, FLICK);
            flicked.current = speed < FLICK;
          } else if (idle) {
            toward(0, WIND_DOWN);
          } else if (speed > FASTEST) {
            toward(FASTEST, WIND_DOWN);
          } else {
            if (speed < BRISK) toward(BRISK, SPIN_UP);
            speed = Math.min(FASTEST, speed + GAIN * seconds);
          }
          at += speed * seconds;
        }
        if (!idle || speed === 0) landing = null;

        const view = `${at} ${canvas.width} ${canvas.height}`;
        if (view !== drawn) {
          drawn = view;
          draw();
        }
        // At rest it stops asking for frames, until it is touched again.
        running = !still.matches && !(idle && speed === 0 && at === HOME);
        if (running) frame(animate);
      };
      wake.current = () => {
        if (running) return;
        running = true;
        last = performance.now();
        frame(animate);
      };
      draw();
      canvas.style.opacity = "1";
      return draw;
    },
    [distance, color]
  );

  return (
    <Box
      component="button"
      type="button"
      aria-label={label}
      onPointerEnter={(event) => {
        // A finger has no hover: it only spins it with a press.
        if (event.pointerType !== "mouse") return;
        touched.current = true;
        wake.current();
      }}
      onPointerLeave={() => {
        touched.current = false;
      }}
      onClick={() => {
        flicked.current = true;
        wake.current();
        onPress?.();
      }}
      sx={{
        appearance: "none",
        display: "block",
        width: "100%",
        height: "100%",
        p: 0,
        border: 0,
        borderRadius: 4,
        background: "none",
        cursor: "pointer",
        WebkitTapHighlightColor: "transparent",
        "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 4 },
      }}
    >
      <Scene setup={setup} fallback={fallback} />
    </Box>
  );
}
