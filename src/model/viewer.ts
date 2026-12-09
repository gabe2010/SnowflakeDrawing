import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { saveFile } from '../download';
import { askName } from '../name';
import type { Stroke } from '../types';
import { PRINT, buildPrintModel } from './geometry';
import { pieceGeometry } from './mesh';

const fmt = (mm: number) => `${mm.toFixed(1).replace(/\.0$/, '')} mm`;

let dialog: HTMLDialogElement | null = null;

function getDialog(): HTMLDialogElement {
  if (dialog) return dialog;
  dialog = document.createElement('dialog');
  dialog.className = 'modal';
  dialog.setAttribute('aria-labelledby', 'model-title');
  dialog.innerHTML = `
    <div class="modal-inner">
      <header>
        <h2 id="model-title">3D print model</h2>
        <button class="btn" type="button" data-close aria-label="Close">✕</button>
      </header>
      <div class="viewer" aria-label="3D preview. Drag to rotate, pinch or scroll to zoom."></div>
      <p class="model-info"></p>
      <ul class="model-notes"></ul>
      <footer>
        <button class="btn" type="button" data-close>Close</button>
        <button class="btn btn-primary" type="button" data-download>Download STL</button>
      </footer>
    </div>`;
  document.body.appendChild(dialog);
  dialog.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('[data-close]') || e.target === dialog) dialog!.close();
  });
  return dialog;
}

/** Build the printable model from the drawing and show it in a preview dialog. */
export function open3dModel(strokes: Stroke[], canvasSize: number): void {
  const dlg = getDialog();
  const viewerEl = dlg.querySelector<HTMLDivElement>('.viewer')!;
  const info = dlg.querySelector<HTMLParagraphElement>('.model-info')!;
  const notes = dlg.querySelector<HTMLUListElement>('.model-notes')!;
  const downloadBtn = dlg.querySelector<HTMLButtonElement>('[data-download]')!;
  viewerEl.replaceChildren();
  notes.replaceChildren();

  const model = buildPrintModel(strokes, canvasSize);
  dlg.showModal();

  if (!model) {
    info.textContent = 'Draw a snowflake first, then come back here to turn it into a 3D model.';
    downloadBtn.disabled = true;
    downloadBtn.onclick = null;
    dlg.onclose = null;
    return;
  }
  downloadBtn.disabled = false;

  info.textContent =
    `${fmt(model.widthMm)} wide × ${fmt(model.heightMm)} tall × ${fmt(PRINT.depthMm)} thick, ` +
    `plus a hanging ring (${fmt(PRINT.ring.outerDiameterMm)} across) at the top.`;
  const addNote = (text: string) => {
    const li = document.createElement('li');
    li.textContent = text;
    notes.appendChild(li);
  };
  if (model.removedPieces > 0) {
    addNote(
      `${model.removedPieces} loose ${model.removedPieces === 1 ? 'piece doesn’t' : 'pieces don’t'} touch the main snowflake, so ${model.removedPieces === 1 ? 'it was' : 'they were'} left out.`,
    );
  }
  if (model.thickenedStrokes > 0) {
    addNote(
      `Lines thinner than ${fmt(PRINT.minLineMm)} were made ${fmt(PRINT.minLineMm)} wide so they print strongly (your drawing is unchanged).`,
    );
  }

  // --- the model ---
  const material = new THREE.MeshStandardMaterial({ color: 0xe4f3ff, roughness: 0.42, metalness: 0.05 });
  const flakeGeo = pieceGeometry(model.flake, PRINT.depthMm);
  const ringGeo = pieceGeometry(model.ring, PRINT.ring.depthMm);
  const group = new THREE.Group();
  group.add(new THREE.Mesh(flakeGeo, material), new THREE.Mesh(ringGeo, material));
  group.updateMatrixWorld(true);

  // --- the scene ---
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b1426);
  scene.add(group);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x1d3150, 1.3));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(40, 60, 90);
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0x8fd3ff, 1.2);
  rim.position.set(-60, -40, 30);
  scene.add(rim);

  const box = new THREE.Box3().setFromObject(group);
  const centre = box.getCenter(new THREE.Vector3());
  const radius = box.getBoundingSphere(new THREE.Sphere()).radius;

  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 2000);
  const dist = radius / Math.sin(THREE.MathUtils.degToRad(35 / 2)) * 1.05;
  camera.position.set(centre.x, centre.y - dist * 0.45, centre.z + dist * 0.89);
  camera.lookAt(centre);

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  viewerEl.appendChild(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(centre);
  controls.minDistance = radius * 1.2;
  controls.maxDistance = dist * 3;
  controls.update();

  const render = () => renderer.render(scene, camera);
  controls.addEventListener('change', render);

  const resize = () => {
    const w = viewerEl.clientWidth;
    const h = viewerEl.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    render();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(viewerEl);
  resize();

  downloadBtn.onclick = async () => {
    const name = await askName('a 3D model (.stl)');
    if (!name) return;
    const data = new STLExporter().parse(group, { binary: true }) as DataView;
    const blob = new Blob([data.buffer as ArrayBuffer], { type: 'model/stl' });
    await saveFile(blob, `${name}.stl`);
  };

  dlg.onclose = () => {
    ro.disconnect();
    controls.dispose();
    flakeGeo.dispose();
    ringGeo.dispose();
    material.dispose();
    renderer.dispose();
    renderer.domElement.remove();
    downloadBtn.onclick = null;
    dlg.onclose = null;
  };
}
