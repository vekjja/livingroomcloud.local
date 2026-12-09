import { darken, lighten } from "@mui/material/styles";
import * as THREE from "three";
import { SVGLoader } from "three/addons/loaders/SVGLoader.js";
import { toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";

// The outlines are drawn in a square of this size.
const SQUARE = 512;

// Which of the coin's two materials is for the front and the back. The other
// is for the rim and the walls of the holes.
const FACE = 0;

// The logo's shades, from the top left of the cloud to the bottom right, made
// from the theme's accent as the flat logo's are (Logo.js).
function shades(color) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SQUARE;
  const context = canvas.getContext("2d");
  if (context) {
    const gradient = context.createLinearGradient(180, 100, 300, 400);
    gradient.addColorStop(0, lighten(color, 0.65));
    gradient.addColorStop(0.45, color);
    gradient.addColorStop(1, darken(color, 0.35));
    context.fillStyle = gradient;
    context.fillRect(0, 0, SQUARE, SQUARE);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/**
 * coin is the logo as a thick coin, `width` across, in the shades of `color`:
 * a cloud with a rounded rim, and the couch cut right through it. Its middle
 * is at the origin. It is the same as on livingroom.cloud.
 */
export function coin(outline, width, color) {
  const drawing = new SVGLoader().parse(`<svg xmlns="http://www.w3.org/2000/svg"><path fill-rule="evenodd" d="${outline}"/></svg>`);
  const shapes = drawing.paths.flatMap((path) => SVGLoader.createShapes(path));
  // The rim is taken from the shape and not added to it, so the thin strips
  // around the cushions stay as far apart as they are drawn.
  const extruded = new THREE.ExtrudeGeometry(shapes, {
    depth: 50,
    curveSegments: 40,
    bevelThickness: 4,
    bevelSize: 3,
    bevelOffset: -3,
    bevelSegments: 4,
  });

  // Every point takes the shade the flat logo has in that place.
  const points = extruded.getAttribute("position");
  const uv = extruded.getAttribute("uv");
  for (let i = 0; i < points.count; i++) {
    uv.setXY(i, points.getX(i) / SQUARE, 1 - points.getY(i) / SQUARE);
  }

  // The curves are made of short straight pieces. This shades them as one,
  // and then makes the two faces flat again, up to where the rim begins.
  const geometry = toCreasedNormals(extruded, Math.PI / 5);
  geometry.center();
  const place = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  for (const group of geometry.groups) {
    for (let i = group.start; group.materialIndex === FACE && i < group.start + group.count; i++) {
      normal.setXYZ(i, 0, 0, Math.sign(place.getZ(i)));
    }
  }
  // A drawing counts down from the top. Half a turn puts it upright, and
  // unlike a mirror keeps the outside out.
  geometry.rotateX(Math.PI);
  geometry.computeBoundingBox();
  const size = geometry.boundingBox?.getSize(new THREE.Vector3());
  const scale = width / (size?.x || SQUARE);
  geometry.scale(scale, scale, scale);

  const map = shades(color);
  // Satin, not polished: it takes the light softly and mirrors nothing.
  const face = new THREE.MeshStandardMaterial({ map, metalness: 0, roughness: 0.8 });
  const rim = new THREE.MeshStandardMaterial({ map, color: 0xa8a8a8, metalness: 0.05, roughness: 0.7 });
  return new THREE.Mesh(geometry, [face, rim]);
}
