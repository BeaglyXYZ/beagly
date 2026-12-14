// The live 3D Beagly in the hero: loads the rigged mascot, lights it like the evidence room,
// and drives head and pupils from the pointer, with idle glances, breathing and blinks.
// Browser only: import it dynamically from a Client Component.
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

export type BeaglyScene = {
  canvas: HTMLCanvasElement;
  /** Starts or stops the render loop (stop it while the hero is off screen). */
  setRunning: (running: boolean) => void;
  dispose: () => void;
};

type Options = {
  modelUrl: string;
  /** Called once the model is on screen, so the page can fade the canvas in. */
  onReady?: () => void;
  /** Bytes of the model downloaded so far, and its size (0 when the server does not send it). */
  onProgress?: (loaded: number, total: number) => void;
  /** The model could not be loaded. */
  onError?: () => void;
};

// Where Beagly stands: [paw height in model units, share of the viewport height, horizontal centre
// as a share of the width, extra drop]. Below 760px he is centred.
const PLACE = { pawY: 0.32, heightFrac: 0.88, centerX: 0.75 };
const MOBILE_MAX = 760;
// Face centre in the rest pose, in model units, used to aim the gaze from the head's screen position.
const FACE_Y = 0.78;
// Entrance: he rises from below the frame with a small overshoot, like hellonear's mascot.
const INTRO = { delay: 0.15, duration: 1.3, from: 0.85 } as const;
const easeOutBack = (x: number) => {
  const c1 = 1.25;
  const c3 = c1 + 1;
  return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2;
};

export function createBeaglyScene({
  modelUrl,
  onReady,
  onProgress,
  onError,
}: Options): BeaglyScene {
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.95;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.16;

  const camera = new THREE.PerspectiveCamera(30, innerWidth / innerHeight, 0.05, 50);
  camera.position.set(0, 0.55, 2.6);
  camera.lookAt(0, 0.55, 0);
  const targetY = 0.55;

  // One warm pendant lamp up-left over the evidence board, everything else cool and dark.
  const key = new THREE.DirectionalLight("#ffd3a0", 2.4);
  key.position.set(-1.6, 2.8, 0.9);
  const rimWarm = new THREE.DirectionalLight("#ffbf7a", 2.6);
  rimWarm.position.set(-1.2, 1.6, -2.4);
  const rimCool = new THREE.DirectionalLight("#8fa6c8", 1.1);
  rimCool.position.set(1.9, 1.0, -1.4);
  const hemi = new THREE.HemisphereLight("#5d6678", "#121216", 0.55);
  const fill = new THREE.DirectionalLight("#7e8fb0", 0.25);
  fill.position.set(1.6, 0.4, 2.4);
  scene.add(key, rimWarm, rimCool, hemi, fill);

  // ---- model and bones
  let model: THREE.Object3D | null = null;
  const bones: Record<string, THREE.Bone> = {};
  const rest: Record<string, THREE.Quaternion> = {};
  const axes: Record<string, Record<"up" | "side" | "fwd", THREE.Vector3>> = {};
  const WORLD = {
    up: new THREE.Vector3(0, 1, 0),
    side: new THREE.Vector3(1, 0, 0),
    fwd: new THREE.Vector3(0, 0, 1),
  };

  // Pupils and blinks are drawn in the shader over the painted eyes; the model geometry is untouched.
  const eyeUniforms = {
    uRest: { value: new THREE.Matrix4() },
    uPupil: { value: new THREE.Vector2() },
    uBlink: { value: 0 },
  };
  const lids: THREE.Mesh[] = [];
  let disposed = false;

  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  loader.load(
    modelUrl,
    (gltf) => {
      if (disposed) return;
      const root = gltf.scene;
      scene.add(root);
      model = root;
      root.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) o.frustumCulled = false;
        if ((o as THREE.Bone).isBone) bones[o.name.replace(/[^a-zA-Z]/g, "")] = o as THREE.Bone;
      });
      root.updateMatrixWorld(true);
      root.traverse((o) => {
        const mesh = o as THREE.SkinnedMesh;
        if (mesh.isSkinnedMesh && !o.name.startsWith("brow") && !o.name.startsWith("vest")) {
          setupEyes(mesh);
        }
      });
      makeLids();
      for (const [name, bone] of Object.entries(bones)) {
        rest[name] = bone.quaternion.clone();
        const inv = bone.getWorldQuaternion(new THREE.Quaternion()).invert();
        axes[name] = {
          up: WORLD.up.clone().applyQuaternion(inv),
          side: WORLD.side.clone().applyQuaternion(inv),
          fwd: WORLD.fwd.clone().applyQuaternion(inv),
        };
      }
      placeModel();
      onReady?.();
    },
    (e) => onProgress?.(e.loaded, e.lengthComputable ? e.total : 0),
    () => onError?.(),
  );

  function setupEyes(mesh: THREE.SkinnedMesh) {
    // Rest-pose position: dequantization lives in the inverse bind matrices, so bone world * boneInverse gives it.
    const skeleton = mesh.skeleton;
    skeleton.bones[0].updateMatrixWorld(true);
    eyeUniforms.uRest.value.multiplyMatrices(
      skeleton.bones[0].matrixWorld,
      skeleton.boneInverses[0],
    );
    const material = mesh.material as THREE.MeshStandardMaterial;
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, eyeUniforms);
      shader.vertexShader = `uniform mat4 uRest;\nvarying vec3 vRestPos;\n${shader.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvRestPos = (uRest * vec4(position, 1.0)).xyz;",
      )}`;
      shader.fragmentShader = `${EYE_FRAGMENT_HEADER}${shader.fragmentShader
        .replace("#include <map_fragment>", EYE_MAP_FRAGMENT)
        .replace("#include <normal_fragment_maps>", EYE_NORMAL_FRAGMENT)
        .replace(
          "#include <roughnessmap_fragment>",
          "#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.32, eyeOpen);",
        )}`;
    };
    material.needsUpdate = true;
  }

  // 3D eyelids: skin shells over the round eye bulges, attached to the head bone, shown only mid-blink.
  function makeLids() {
    const head = bones.head;
    if (!head) return;
    head.updateMatrixWorld(true);
    const headQ = head.getWorldQuaternion(new THREE.Quaternion()).invert();
    for (const side of [1, -1]) {
      const center = new THREE.Vector3(side * 0.077, 0.774, 0.0951);
      const material = new THREE.MeshStandardMaterial({
        color: new THREE.Color().setRGB(0.22, 0.222, 0.25, THREE.SRGBColorSpace),
        roughness: 0.72,
      });
      material.onBeforeCompile = (shader) => {
        shader.uniforms.uBlink = eyeUniforms.uBlink;
        shader.uniforms.uC = { value: center };
        shader.vertexShader = `varying vec3 vR;\n${shader.vertexShader.replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\nvR = position;",
        )}`;
        shader.fragmentShader = `uniform float uBlink;\nuniform vec3 uC;\nvarying vec3 vR;\n${shader.fragmentShader.replace(
          "#include <color_fragment>",
          LID_COLOR_FRAGMENT,
        )}`;
      };
      const lid = new THREE.Mesh(new THREE.SphereGeometry(0.0545, 64, 48), material);
      lid.position.copy(head.worldToLocal(center.clone()));
      lid.quaternion.copy(headQ);
      lid.visible = false;
      head.add(lid);
      lids.push(lid);
    }
  }

  // Pose helper: rest rotation, then rotations about WORLD axes converted to bone-local axes.
  const tmpQ = new THREE.Quaternion();
  function pose(name: string, rotations: Array<["up" | "side" | "fwd", number]>) {
    const bone = bones[name];
    if (!bone) return;
    bone.quaternion.copy(rest[name]);
    for (const [axis, angle] of rotations) {
      if (angle) bone.quaternion.multiply(tmpQ.setFromAxisAngle(axes[name][axis], angle));
    }
  }

  // ---- gaze: measured from Beagly's head on screen, so a cursor in the middle of the page reads as "to his left"
  const mouse = new THREE.Vector2();
  const look = new THREE.Vector2();
  const headPx = { x: innerWidth / 2, y: innerHeight / 2 };
  const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));
  const onPointerMove = (e: PointerEvent) => {
    mouse.set(
      clamp1((e.clientX - headPx.x) / (innerWidth * 0.5)),
      clamp1((e.clientY - headPx.y) / (innerHeight * 0.5)),
    );
    still = 0;
  };
  const onPointerLeave = () => {
    still = Math.max(still, IDLE.delay - 0.4);
  };

  // Idle look-around: when the pointer is still (or gone) he glances about on his own.
  const IDLE = { delay: 2, hold: [0.6, 2], x: [0.3, 0.8], y: 0.3, roll: 0.1, center: 0.2 } as const;
  let still = 0;
  let idleK = 0;
  let glanceWait = 0;
  let glanceSide = 1;
  const glance = new THREE.Vector3();
  const gHead = new THREE.Vector3();
  const gEye = new THREE.Vector2();
  const rand = (a: number, b: number) => a + Math.random() * (b - a);
  function nextGlance() {
    if (Math.random() < IDLE.center) {
      glance.set(0, rand(-0.1, 0.1), 0);
    } else {
      if (Math.random() < 0.8) glanceSide = -glanceSide;
      glance.set(
        glanceSide * rand(IDLE.x[0], IDLE.x[1]),
        Math.random() < 0.4 ? rand(-IDLE.y, IDLE.y) : rand(-0.08, 0.08),
        Math.random() < 0.3 ? (Math.random() < 0.5 ? -1 : 1) * rand(0.5, 1) * IDLE.roll : 0,
      );
    }
    glanceWait = 0.9 + rand(IDLE.hold[0], IDLE.hold[1]);
  }

  let blinkWait = 1.2;
  let blinkT = -1;
  const timer = new THREE.Timer();
  // Seconds since the model loaded; drives the entrance. Reduced motion skips it.
  let introT = reduceMotion.matches ? Number.POSITIVE_INFINITY : 0;
  let baseY = 0;
  let riseDistance = 0;

  function animate() {
    timer.update();
    const dt = Math.min(timer.getDelta(), 0.05);
    const t = timer.getElapsed();
    if (model && Object.keys(rest).length) {
      const reduce = reduceMotion.matches;
      still += dt;
      const idle = !reduce && still > IDLE.delay;
      if (idle) {
        glanceWait -= dt;
        if (glanceWait <= 0) nextGlance();
        gEye.x = THREE.MathUtils.damp(gEye.x, glance.x, 12, dt);
        gEye.y = THREE.MathUtils.damp(gEye.y, glance.y, 12, dt);
        gHead.lerp(glance, 1 - Math.exp(-6 * dt));
      } else if (idleK < 0.01) {
        gHead.set(look.x, look.y, 0);
        gEye.copy(look);
        glanceWait = 0.3;
      }
      idleK = THREE.MathUtils.damp(idleK, idle ? 1 : 0, idle ? 3 : 5, dt);

      const tx = THREE.MathUtils.lerp(mouse.x, gHead.x, idleK);
      const ty = THREE.MathUtils.lerp(mouse.y, gHead.y, idleK);
      look.x += (tx - look.x) * Math.min(1, dt * 4);
      look.y += (ty - look.y) * Math.min(1, dt * 4);

      const breathe = reduce ? 0 : Math.sin(t * 1.6);
      pose("chest", [["side", breathe * 0.022]]);
      pose("spine", [["side", breathe * 0.012]]);

      const px = THREE.MathUtils.lerp(look.x, gEye.x, idleK);
      const py = THREE.MathUtils.lerp(look.y, gEye.y, idleK);
      eyeUniforms.uPupil.value.set(px * 0.0075, -py * 0.006);

      if (!reduce) {
        blinkWait -= dt;
        if (blinkWait <= 0) {
          blinkT = 0;
          blinkWait = Math.random() < 0.18 ? 0.28 : 2.2 + Math.random() * 3.3;
        }
        if (blinkT >= 0) {
          blinkT += dt;
          const close = 0.07;
          const hold = 0.04;
          const open = 0.11;
          eyeUniforms.uBlink.value =
            blinkT < close
              ? blinkT / close
              : blinkT < close + hold
                ? 1
                : Math.max(0, 1 - (blinkT - close - hold) / open);
          if (blinkT > close + hold + open) {
            blinkT = -1;
            eyeUniforms.uBlink.value = 0;
          }
        }
      } else {
        eyeUniforms.uBlink.value = 0;
      }

      pose("head", [
        ["up", look.x * 0.55],
        ["side", look.y * 0.28 + breathe * 0.012],
        ["fwd", gHead.z * idleK],
      ]);
      for (const lid of lids) lid.visible = eyeUniforms.uBlink.value > 0.001;
    }
    if (model && introT < INTRO.delay + INTRO.duration) {
      introT += dt;
      const k = Math.min(1, Math.max(0, (introT - INTRO.delay) / INTRO.duration));
      model.position.y = baseY - (1 - easeOutBack(k)) * riseDistance;
    }
    renderer.render(scene, camera);
  }

  // Scale and place him from the viewport: same framing at every size.
  const faceTmp = new THREE.Vector3();
  function placeModel() {
    if (!model) return;
    const viewH = innerHeight;
    const unitsPerPx =
      (2 * camera.position.z * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / viewH;
    const s =
      (Math.min(viewH * PLACE.heightFrac, innerWidth * 0.9) * unitsPerPx) / (1.12 - PLACE.pawY);
    model.scale.setScalar(s);
    const cx = innerWidth < MOBILE_MAX ? 0.5 : PLACE.centerX;
    baseY = targetY - (viewH / 2) * unitsPerPx - PLACE.pawY * s;
    riseDistance = viewH * unitsPerPx * INTRO.from;
    model.position.set((cx - 0.5) * innerWidth * unitsPerPx, baseY, 0);
    faceTmp.set(0, FACE_Y, 0).multiplyScalar(s).add(model.position).project(camera);
    if (introT < INTRO.delay + INTRO.duration) model.position.y = baseY - riseDistance;
    headPx.x = ((faceTmp.x + 1) / 2) * innerWidth;
    headPx.y = ((1 - faceTmp.y) / 2) * innerHeight;
  }

  const onResize = () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    placeModel();
  };

  addEventListener("pointermove", onPointerMove, { passive: true });
  document.documentElement.addEventListener("pointerleave", onPointerLeave);
  addEventListener("resize", onResize);

  let running = false;
  const setRunning = (next: boolean) => {
    if (next === running || disposed) return;
    running = next;
    if (running) timer.reset();
    renderer.setAnimationLoop(running ? animate : null);
  };
  setRunning(true);

  return {
    canvas: renderer.domElement,
    setRunning,
    dispose() {
      disposed = true;
      renderer.setAnimationLoop(null);
      removeEventListener("pointermove", onPointerMove);
      document.documentElement.removeEventListener("pointerleave", onPointerLeave);
      removeEventListener("resize", onResize);
      scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry.dispose();
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of materials) {
          for (const value of Object.values(m)) if (value instanceof THREE.Texture) value.dispose();
          m.dispose();
        }
      });
      scene.environment?.dispose();
      pmrem.dispose();
      timer.dispose();
      renderer.dispose();
    },
  };
}

// ---- shader chunks (eye area in rest-pose model units)
const EYE_FRAGMENT_HEADER = `uniform vec2 uPupil;
uniform float uBlink;
varying vec3 vRestPos;
float eyeOpen = 0.0;
vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }
`;

const EYE_MAP_FRAGMENT = `#include <map_fragment>
if (vRestPos.z > 0.10) {
  vec2 p = vRestPos.xy;
  float side = sign(p.x);
  vec2 c = vec2(side * 0.085, 0.783);
  vec2 d = p - c;
  float r = length(d / vec2(0.0375, 0.0345));
  if (r < 1.12) {
    vec3 col = lin(vec3(0.846, 0.841, 0.854));
    vec2 pc = c + vec2(-side * 0.0075, 0.0) + uPupil;
    float rp = length(p - pc);
    vec3 pupil = mix(lin(vec3(0.19, 0.146, 0.139)), lin(vec3(0.165, 0.12, 0.115)), smoothstep(0.0, 0.026, rp));
    col = mix(col, pupil, 1.0 - smoothstep(0.0285, 0.0300, rp));
    vec3 eye = mix(col, diffuseColor.rgb, smoothstep(0.97, 1.03, r));
    float covered = smoothstep(0.75, 1.0, uBlink) * smoothstep(0.80, 0.95, r);
    eye = mix(eye, lin(vec3(0.22, 0.222, 0.25)) * 0.9, covered);
    eyeOpen = (1.0 - covered) * (1.0 - smoothstep(0.97, 1.03, r));
    diffuseColor.rgb = mix(eye, diffuseColor.rgb, smoothstep(1.06, 1.12, r));
  }
}`;

const EYE_NORMAL_FRAGMENT = `#include <normal_fragment_maps>
if (eyeOpen > 0.001) normal = normalize(mix(normal, nonPerturbedNormal, eyeOpen));`;

const LID_COLOR_FRAGMENT = `#include <color_fragment>
vec3 p = vR + uC;
float side = sign(uC.x);
vec2 ec = vec2(side * 0.085, 0.783);
vec2 d = p.xy - ec;
float r = length(d / vec2(0.0375, 0.0345));
if (vR.z < 0.0 || r > 1.07) discard;
float dx = clamp(d.x / 0.0375, -1.0, 1.0);
float lidY = ec.y + 0.037 - uBlink * 0.084 - 0.007 * uBlink * (1.0 - dx * dx);
float above = p.y - lidY;
if (above < 0.0) discard;
diffuseColor.rgb *= mix(0.55, 1.0, smoothstep(0.0, 0.004, above));
diffuseColor.rgb = mix(vec3(0.012), diffuseColor.rgb, smoothstep(0.0008, 0.0022, above));`;
