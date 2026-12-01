import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import type { Project } from '../core/types';
import type { Fabrication, Model } from '../core/pipeline';
import { FINISH } from '../core/colors';
import { partLabel } from '../core/sheets';

/** Binary glTF (metres, Y up as the format requires), one named mesh per fabricated part. */
export function exportGlb(model: Model, fab: Fabrication | null, project: Project): Promise<ArrayBuffer> {
  const m = model.skin.mesh;
  const fin = FINISH[project.material.finish] ?? FINISH.corten;
  const color = project.material.finish === 'painted' ? new THREE.Color(project.material.color) : new THREE.Color().setRGB(fin.color[0] / 255, fin.color[1] / 255, fin.color[2] / 255, THREE.SRGBColorSpace);
  const material = new THREE.MeshStandardMaterial({ color, metalness: fin.metalness, roughness: fin.roughness, flatShading: true, name: fin.label });
  const root = new THREE.Group();
  root.name = project.name;
  const groups: { name: string; faces: number[] }[] = fab ? fab.unf.parts.map((p) => ({ name: partLabel(p.id), faces: p.faces })) : [{ name: 'sculpture', faces: Array.from({ length: m.tri.length / 3 }, (_, i) => i) }];
  for (const g of groups) {
    const pos = new Float32Array(g.faces.length * 9);
    g.faces.forEach((f, i) => {
      for (let k = 0; k < 3; k++) {
        const v = m.tri[f * 3 + k] * 3;
        // Z-up -> Y-up
        pos[i * 9 + k * 3] = m.pos[v];
        pos[i * 9 + k * 3 + 1] = m.pos[v + 2];
        pos[i * 9 + k * 3 + 2] = -m.pos[v + 1];
      }
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = g.name;
    root.add(mesh);
  }
  return new Promise((resolve, reject) => {
    new GLTFExporter().parse(root, (res) => resolve(res as ArrayBuffer), (err) => reject(err), { binary: true });
  });
}
