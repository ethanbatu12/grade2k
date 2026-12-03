// Main-menu backdrop: a spinning ball over a spotlit slice of hardwood.
import * as THREE from 'three';
import { ballTexture } from './textures.js';

export function mountHero(el) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  el.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 50);
  camera.position.set(0, 0.6, 4.2);
  camera.lookAt(0, 0.3, 0);

  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.75, 64, 40), new THREE.MeshStandardMaterial({ map: ballTexture(), roughness: 0.7 }));
  ball.position.set(0.6, 0.55, 0);
  scene.add(ball);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(3.2, 48), new THREE.MeshStandardMaterial({ color: '#c98d55', roughness: 0.5 }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -0.2;
  scene.add(floor);
  const spot = new THREE.SpotLight('#ffd9b0', 60, 12, 0.5, 0.7, 1.5);
  spot.position.set(1.5, 5, 2.5); spot.target = ball;
  scene.add(spot, new THREE.HemisphereLight('#6b8cff', '#1a0d05', 0.5));
  const rim = new THREE.PointLight('#22d3ee', 8, 6); rim.position.set(-2, 1.5, -1.5);
  scene.add(rim);

  const size = () => {
    const w = el.clientWidth, h = el.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.position.z = camera.aspect < 1.2 ? 4.2 * 1.2 / camera.aspect : 4.2; // keep the ball in frame on narrow windows
    camera.updateProjectionMatrix();
  };
  size();
  const ro = new ResizeObserver(size); ro.observe(el);
  let raf, t0 = performance.now(), alive = true;
  const loop = (now) => {
    if (!alive) return;
    raf = requestAnimationFrame(loop);
    const t = (now - t0) / 1000;
    ball.rotation.y = t * 0.6; ball.rotation.x = Math.sin(t * 0.4) * 0.3;
    ball.position.y = 0.55 + Math.abs(Math.sin(t * 2.2)) * 0.5;
    renderer.render(scene, camera);
  };
  raf = requestAnimationFrame(loop);
  return () => {
    alive = false; cancelAnimationFrame(raf); ro.disconnect();
    scene.traverse(o => { o.geometry?.dispose?.(); o.material?.map?.dispose?.(); o.material?.dispose?.(); });
    renderer.dispose(); renderer.forceContextLoss?.();
  };
}
