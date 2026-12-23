// 2D 紙片娃娃：把 3D 角色拆成頭、身體、手、腳，各拍一張「貼紙」（加白邊），再組成會走路的紙娃娃
// 所有髮型、衣服、配件都直接沿用 avatar.js，不用另外畫圖
import * as THREE from 'three';
import { buildAvatar, addLights, disposeTree, normalize } from './avatar.js';

const YAW = 0.5; // 拍照時稍微側身，走路才看得出方向（朝畫面右邊）
const PPU = 440; // 每單位高度的像素（角色約 1 單位高）
const VIEW = { l: -0.75, r: 0.75, t: 1.45, b: -0.08 };
const W = Math.round((VIEW.r - VIEW.l) * PPU), H = Math.round((VIEW.t - VIEW.b) * PPU);
const EDGE = 6; // 白邊寬度（像素）

let studio;
function getStudio() {
  if (studio) return studio;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(1);
  renderer.setSize(W, H, false);
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  addLights(scene);
  const camera = new THREE.OrthographicCamera(VIEW.l, VIEW.r, VIEW.t, VIEW.b, 0.1, 10);
  camera.position.z = 5;
  return (studio = { renderer, scene, camera });
}

// 拍下目前看得到的零件 → 裁掉空白、加白邊
function snap({ renderer, scene, camera }) {
  renderer.render(scene, camera);
  const raw = document.createElement('canvas');
  raw.width = W; raw.height = H;
  const rg = raw.getContext('2d', { willReadFrequently: true });
  rg.drawImage(renderer.domElement, 0, 0);
  const px = rg.getImageData(0, 0, W, H).data;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (px[(y * W + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  const pad = EDGE + 3;
  x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
  const w = x1 - x0, h = y1 - y0;
  const white = document.createElement('canvas');
  white.width = w; white.height = h;
  const wg = white.getContext('2d');
  wg.drawImage(raw, -x0, -y0);
  wg.globalCompositeOperation = 'source-in';
  wg.fillStyle = '#fff';
  wg.fillRect(0, 0, w, h);
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    g.drawImage(white, Math.cos(a) * EDGE, Math.sin(a) * EDGE);
  }
  g.drawImage(raw, -x0, -y0);
  return { cv, w: w / PPU, h: h / PPU, x: VIEW.l + (x0 + w / 2) / PPU, y: VIEW.t - (y0 + h / 2) / PPU };
}

// 同一個角色會同時出現在預覽、列表、地圖：拍過的先留著
const cache = new Map();
function photograph(c) {
  const key = JSON.stringify(c);
  if (cache.has(key)) return cache.get(key);
  const st = getStudio();
  const doll = buildAvatar(c);
  const { body, legs, arms, head, face } = doll.userData.parts;
  doll.rotation.y = YAW;
  st.scene.add(doll);
  doll.updateMatrixWorld(true);
  const at = (o, dy = 0) => { const v = o.getWorldPosition(new THREE.Vector3()); return [v.x, v.y + dy]; };
  const limbs = new Set([...legs, ...arms, head]);
  const all = [...body.children];
  doll.children.forEach(o => { if (o !== body) o.visible = false; }); // 影子另外做
  const shoot = test => { all.forEach(o => (o.visible = test(o))); return snap(st); };
  const only = o => shoot(x => x === o);
  const headPivot = at(head, -0.2);
  // 前面的頭：身體當成看不見的遮擋物，長髮垂在背後的部分就不會蓋住衣服（完整的頭墊在最底層）
  const torso = all.filter(o => !limbs.has(o));
  const headFront = () => {
    torso.forEach(o => { o.renderOrder = -1; o.material.colorWrite = false; });
    const pic = shoot(o => o === head || !limbs.has(o));
    torso.forEach(o => { o.material.colorWrite = true; });
    return pic;
  };
  const parts = {
    headBack: { pic: only(head), pivot: headPivot },
    armFar: { pic: only(arms[0]), pivot: at(arms[0]) },
    legFar: { pic: only(legs[0]), pivot: at(legs[0]) },
    legNear: { pic: only(legs[1]), pivot: at(legs[1]) },
    torso: { pic: shoot(o => !limbs.has(o)), pivot: [0, 0] },
    head: { pic: headFront(), pivot: headPivot },
    armNear: { pic: only(arms[1]), pivot: at(arms[1]) },
  };
  face.blink(true);
  parts.head.shut = headFront();
  st.scene.remove(doll);
  disposeTree(doll);
  cache.set(key, parts);
  if (cache.size > 12) cache.delete(cache.keys().next().value);
  return parts;
}

const texture = cv => {
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
};

export function buildPaper(cfg) {
  const c = normalize(cfg);
  const parts = photograph(c);
  const root = new THREE.Group();
  const card = new THREE.Group(); // 整張紙片：轉向鏡頭、左右翻面
  const body = new THREE.Group(); // 走路時上下跳
  root.add(card);
  card.add(body);
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.2, 32),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.2, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.003;
  root.add(shadow);

  const j = {};
  Object.entries(parts).forEach(([name, { pic, shut, pivot }], i) => {
    const g = (j[name] = new THREE.Group());
    g.position.set(pivot[0], pivot[1], i * 0.008); // 一層一層疊起來
    body.add(g);
    if (!pic) return;
    const open = texture(pic.cv);
    const material = new THREE.MeshBasicMaterial({ map: open, transparent: true, alphaTest: 0.3, side: THREE.DoubleSide, toneMapped: false });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(pic.w, pic.h), material);
    m.position.set(pic.x - pivot[0], pic.y - pivot[1], 0);
    m.renderOrder = 10 + i;
    g.add(m);
    if (shut) {
      material.userData.maps = [open, texture(shut.cv)];
      j.blink = on => { material.map = material.userData.maps[on ? 1 : 0]; };
    }
  });

  let onMap = false, dir = 1, turn = 1, last = 0, blinkAt = 2, x = 0;
  // 地圖用：紙片永遠正對鏡頭，走路方向只決定面向左或右
  root.userData.faceCamera = (heading, bearing, pitch) => {
    onMap = true;
    card.rotation.set(pitch - Math.PI / 2, 0, 0);
    root.rotation.y = -bearing;
    const right = Math.sin(heading + bearing);
    if (Math.abs(right) > 0.15) dir = Math.sign(right); // 幾乎直走時不要一直翻來翻去
  };
  root.userData.update = (t, walking) => {
    const dt = Math.min(0.1, Math.max(0, t - last));
    last = t;
    // 預覽時在原地來回走
    if (!onMap) {
      if (walking) {
        x += dir * dt * 0.28;
        if (Math.abs(x) > 0.3) { x = Math.sign(x) * 0.3; dir = -Math.sign(x); }
      } else x *= 0.9;
      card.position.x = shadow.position.x = x;
    }
    turn += Math.sign(dir - turn) * Math.min(Math.abs(dir - turn), dt * 9);
    card.scale.x = Math.abs(turn) < 0.04 ? 0.04 : turn; // 翻面瞬間像紙一樣變薄
    if (walking) {
      const s = Math.sin(t * 9);
      j.legNear.rotation.z = s * 0.5;
      j.legFar.rotation.z = -s * 0.5;
      j.armNear.rotation.z = -s * 0.45;
      j.armFar.rotation.z = s * 0.45;
      j.head.rotation.z = Math.sin(t * 9 + 0.6) * 0.05;
      body.position.y = Math.abs(Math.cos(t * 9)) * 0.035;
      body.rotation.z = s * 0.04;
    } else {
      j.legNear.rotation.z *= 0.8;
      j.legFar.rotation.z *= 0.8;
      j.armNear.rotation.z = Math.sin(t * 1.6) * 0.05;
      j.armFar.rotation.z = Math.sin(t * 1.6 + 1) * 0.05;
      j.head.rotation.z = Math.sin(t * 1.2) * 0.04;
      body.position.y = 0;
      body.rotation.z = Math.sin(t * 1.1) * 0.012;
    }
    j.headBack.rotation.z = j.head.rotation.z;
    const k = t - blinkAt;
    j.blink?.(k > 0 && k < 0.13);
    if (k > 0.13) blinkAt = t + 2 + Math.random() * 3;
  };
  root.userData.paper = true;
  root.userData.config = c;
  root.userData.update(0, false);
  return root;
}

// 依照設定做出 3D 公仔或 2D 紙片
export const buildCharacter = cfg => (normalize(cfg).look === 'paper' ? buildPaper(cfg) : buildAvatar(cfg));
