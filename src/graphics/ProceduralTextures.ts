import * as THREE from 'three';

export interface ProceduralTextureSet {
  terrainBump: THREE.CanvasTexture;
  grassAlbedo: THREE.CanvasTexture;
  grassNormal: THREE.CanvasTexture;
  rockAlbedo: THREE.CanvasTexture;
  rockNormal: THREE.CanvasTexture;
  sandRoadAlbedo: THREE.CanvasTexture;
  sandRoadNormal: THREE.CanvasTexture;
  architectureAlbedo: THREE.CanvasTexture;
  architectureNormal: THREE.CanvasTexture;
  oakLeafAlpha: THREE.CanvasTexture;
  pineBoughAlpha: THREE.CanvasTexture;
  meadowGrassAlpha: THREE.CanvasTexture;
  waterNormal: THREE.CanvasTexture;
  particleGlow: THREE.CanvasTexture;
}

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function wrap(v: number, period: number): number {
  return ((v % period) + period) % period;
}

function hash2(ix: number, iy: number, period: number, seed: number): number {
  let n =
    Math.imul(wrap(ix, period), 374761393) +
    Math.imul(wrap(iy, period), 668265263) +
    Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function periodicNoise(x: number, y: number, period: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, period, seed);
  const b = hash2(ix + 1, iy, period, seed);
  const c = hash2(ix, iy + 1, period, seed);
  const d = hash2(ix + 1, iy + 1, period, seed);
  return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy;
}

function periodicFbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += periodicNoise(u * p, v * p, p, seed + i * 79) * amp;
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

function buildNormalFromHeight(height: Float32Array, size: number, strength: number): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(size);
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (height[y * size + xp] - height[y * size + xm]) * strength;
      const dy = (height[yp * size + x] - height[ym * size + x]) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      img.data[i] = Math.floor(((-dx / len) * 0.5 + 0.5) * 255);
      img.data[i + 1] = Math.floor(((-dy / len) * 0.5 + 0.5) * 255);
      img.data[i + 2] = Math.floor(((1 / len) * 0.5 + 0.5) * 255);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

function configureColorTex(canvas: HTMLCanvasElement, repeat = true): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  return tex;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createGrassTextures(): { albedo: THREE.CanvasTexture; normal: THREE.CanvasTexture } {
  const size = 512;
  const [c, ctx] = makeCanvas(size);
  const img = ctx.createImageData(size, size);
  const h = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const n1 = periodicFbm(u, v, 6, 4, 101);
      const n2 = periodicFbm(u, v, 24, 3, 211);
      const n3 = periodicNoise(u * 64, v * 64, 64, 307);
      const val = n1 * 0.55 + n2 * 0.32 + n3 * 0.13;
      h[y * size + x] = val;

      // Rich natural Manor Lords / AoE IV earthy olive-meadow palette
      let r = 64 + val * 44;
      let g = 92 + val * 52;
      let b = 42 + val * 26;

      // Subtle warm loam / dry grass variation
      const soil = Math.max(0, 0.38 - n1) * 2.2;
      r += soil * 36;
      g += soil * 14;
      b += soil * 6;

      const i = (y * size + x) * 4;
      img.data[i] = Math.min(255, Math.max(0, r));
      img.data[i + 1] = Math.min(255, Math.max(0, g));
      img.data[i + 2] = Math.min(255, Math.max(0, b));
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // Layer fine painted grass micro-blades & occasional clover specks (wrapped!)
  const rng = seededRand(4411);
  for (let i = 0; i < 4200; i++) {
    const bx = rng() * size;
    const by = rng() * size;
    const len = 4 + rng() * 9;
    const ang = -Math.PI / 2 + (rng() - 0.5) * 0.85;
    const shade = rng();
    ctx.strokeStyle =
      shade > 0.65
        ? `rgba(128,156,74,${0.25 + rng() * 0.25})`
        : shade > 0.3
        ? `rgba(74,106,46,${0.32 + rng() * 0.25})`
        : `rgba(48,72,30,${0.32 + rng() * 0.2})`;
    ctx.lineWidth = 1.0 + rng() * 1.1;
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        if (bx + ox < -12 || bx + ox > size + 12 || by + oy < -12 || by + oy > size + 12) continue;
        ctx.beginPath();
        ctx.moveTo(bx + ox, by + oy);
        ctx.lineTo(bx + ox + Math.cos(ang) * len, by + oy + Math.sin(ang) * len);
        ctx.stroke();
      }
    }
  }

  return {
    albedo: configureColorTex(c, true),
    normal: buildNormalFromHeight(h, size, 3.2),
  };
}

function createRockTextures(): { albedo: THREE.CanvasTexture; normal: THREE.CanvasTexture } {
  const size = 512;
  const [c, ctx] = makeCanvas(size);
  const img = ctx.createImageData(size, size);
  const h = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const warp = periodicFbm(u, v, 4, 3, 521) * 0.14;
      const strata = Math.sin((v + warp) * Math.PI * 10) * 0.5 + 0.5;
      const n1 = periodicFbm(u, v, 8, 4, 613);
      const ridge = 1 - Math.abs(periodicFbm(u, v, 12, 3, 719) * 2 - 1);
      const val = n1 * 0.5 + strata * 0.22 + ridge * 0.28;
      h[y * size + x] = val;

      const crevice = Math.pow(Math.max(0, 1 - ridge), 2.5) * 0.35;
      const lichen = Math.max(0, periodicFbm(u, v, 10, 2, 811) - 0.64) * 1.4;
      let r = 98 + val * 62 - crevice * 55 + lichen * 18;
      let g = 96 + val * 60 - crevice * 54 + lichen * 28;
      let b = 93 + val * 58 - crevice * 48 - lichen * 4;

      const i = (y * size + x) * 4;
      img.data[i] = Math.min(255, Math.max(0, r));
      img.data[i + 1] = Math.min(255, Math.max(0, g));
      img.data[i + 2] = Math.min(255, Math.max(0, b));
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  return {
    albedo: configureColorTex(c, true),
    normal: buildNormalFromHeight(h, size, 4.8),
  };
}

function createSandRoadTextures(): { albedo: THREE.CanvasTexture; normal: THREE.CanvasTexture } {
  const size = 512;
  const [c, ctx] = makeCanvas(size);
  const img = ctx.createImageData(size, size);
  const h = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const n1 = periodicFbm(u, v, 8, 4, 907);
      const grain = periodicNoise(u * 64, v * 64, 64, 991);
      const ripple = Math.sin((u * 6 + n1 * 1.8) * Math.PI * 2) * 0.5 + 0.5;
      const val = n1 * 0.58 + grain * 0.27 + ripple * 0.15;
      h[y * size + x] = val;

      const i = (y * size + x) * 4;
      img.data[i] = Math.min(255, 148 + val * 54);
      img.data[i + 1] = Math.min(255, 128 + val * 48);
      img.data[i + 2] = Math.min(255, 92 + val * 36);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // Scatter river pebbles & grit
  const rng = seededRand(8821);
  for (let i = 0; i < 1600; i++) {
    const px = rng() * size;
    const py = rng() * size;
    const r = 1.2 + rng() * 3.8;
    const tone = 115 + Math.floor(rng() * 75);
    ctx.fillStyle = `rgba(${tone},${tone - 12},${tone - 26},${0.35 + rng() * 0.35})`;
    ctx.beginPath();
    ctx.ellipse(px, py, r, r * (0.65 + rng() * 0.35), rng() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }

  return {
    albedo: configureColorTex(c, true),
    normal: buildNormalFromHeight(h, size, 3.0),
  };
}

function createArchitectureAtlas(): { albedo: THREE.CanvasTexture; normal: THREE.CanvasTexture } {
  const size = 512;
  const half = 256;
  const [c, ctx] = makeCanvas(size);
  const [nc, nctx] = makeCanvas(size);
  const nHeight = new Float32Array(size * size);
  const rng = seededRand(2026);

  // Quadrant 0: Top-Left (canvas y: 0..256 -> UV v: 0.5..1.0) — Roof Thatch / Shingles
  ctx.fillStyle = '#8b7349';
  ctx.fillRect(0, 0, half, half);
  for (let row = 0; row < 14; row++) {
    const ry = row * (half / 14);
    for (let x = 0; x < half; x += 6) {
      const shade = 0.78 + rng() * 0.42;
      ctx.fillStyle = `rgb(${Math.floor(148 * shade)},${Math.floor(122 * shade)},${Math.floor(74 * shade)})`;
      ctx.fillRect(x, ry, 5 + rng() * 2, half / 14 - 2);
      ctx.fillStyle = 'rgba(42,30,14,0.48)';
      ctx.fillRect(x, ry + half / 14 - 3, 6, 3);
    }
  }
  for (let y = 0; y < half; y++) {
    const rowWave = ((y % (half / 14)) / (half / 14));
    for (let x = 0; x < half; x++) {
      nHeight[y * size + x] = rowWave * 0.75 + Math.sin(x * 0.7) * 0.15;
    }
  }

  // Quadrant 1: Top-Right (canvas x: 256..512, y: 0..256 -> UV u: 0.5..1.0, v: 0.5..1.0) — Dressed Stone Masonry
  ctx.fillStyle = '#6c6860';
  ctx.fillRect(half, 0, half, half);
  const rows = 8;
  const rowH = half / rows;
  for (let r = 0; r < rows; r++) {
    const y0 = r * rowH;
    const offset = (r % 2) * 28;
    for (let bx = -28; bx < half + 28; bx += 52) {
      const x0 = Math.max(half, half + bx + offset);
      const x1 = Math.min(size, half + bx + offset + 48);
      if (x1 <= x0) continue;
      const v = 0.8 + rng() * 0.35;
      const warm = rng() * 14;
      ctx.fillStyle = `rgb(${Math.floor(168 * v + warm)},${Math.floor(162 * v + warm * 0.7)},${Math.floor(150 * v)})`;
      ctx.fillRect(x0 + 2, y0 + 2, Math.max(1, x1 - x0 - 4), rowH - 4);
      // Fill heightmap
      for (let py = Math.floor(y0); py < Math.min(half, Math.floor(y0 + rowH)); py++) {
        for (let px = Math.floor(x0); px < Math.floor(x1); px++) {
          const edge = py - y0 < 3 || y0 + rowH - py < 3 || px - x0 < 3 || x1 - px < 3;
          nHeight[py * size + px] = edge ? 0.1 : 0.75 + rng() * 0.18;
        }
      }
    }
  }

  // Quadrant 2: Bottom-Left (canvas x: 0..256, y: 256..512 -> UV u: 0..0.5, v: 0..0.5) — Aged Oak Timber Planks
  ctx.fillStyle = '#5c3f26';
  ctx.fillRect(0, half, half, half);
  const planks = 8;
  const pW = half / planks;
  for (let p = 0; p < planks; p++) {
    const px0 = p * pW;
    const v = 0.82 + rng() * 0.34;
    ctx.fillStyle = `rgb(${Math.floor(118 * v)},${Math.floor(82 * v)},${Math.floor(50 * v)})`;
    ctx.fillRect(px0 + 1, half, pW - 2, half);
    for (let s = 0; s < 16; s++) {
      ctx.fillStyle = `rgba(45,26,12,${0.12 + rng() * 0.18})`;
      ctx.fillRect(px0 + 2 + rng() * (pW - 5), half, 1.5, half);
    }
    for (let py = half; py < size; py++) {
      for (let px = Math.floor(px0); px < Math.min(half, Math.floor(px0 + pW)); px++) {
        const seam = px - px0 < 2 || px0 + pW - px < 2;
        nHeight[py * size + px] = seam ? 0.12 : 0.65 + Math.sin(px * 0.9 + py * 0.04) * 0.2;
      }
    }
  }

  // Quadrant 3: Bottom-Right (canvas x: 256..512, y: 256..512 -> UV u: 0.5..1.0, v: 0..0.5) — Lime Plaster / Stitched Hide
  for (let py = half; py < size; py++) {
    const v = (py - half) / half;
    for (let px = half; px < size; px++) {
      const u = (px - half) / half;
      const n = periodicFbm(u, v, 8, 3, 1291);
      const val = 0.86 + (n - 0.5) * 0.24;
      ctx.fillStyle = `rgb(${Math.floor(218 * val)},${Math.floor(204 * val)},${Math.floor(178 * val)})`;
      ctx.fillRect(px, py, 1, 1);
      nHeight[py * size + px] = 0.5 + n * 0.35;
    }
  }
  // Subtle stucco grain & hide seam accents
  for (let i = 0; i < 600; i++) {
    ctx.fillStyle = `rgba(120,96,72,${0.08 + rng() * 0.1})`;
    ctx.fillRect(half + rng() * half, half + rng() * half, 2 + rng() * 4, 2 + rng() * 3);
  }

  // Build normal map from atlas heightfield
  const nImg = nctx.createImageData(size, size);
  const strength = 3.6;
  for (let y = 0; y < size; y++) {
    const ym = Math.max(0, y - 1);
    const yp = Math.min(size - 1, y + 1);
    for (let x = 0; x < size; x++) {
      const xm = Math.max(0, x - 1);
      const xp = Math.min(size - 1, x + 1);
      const dx = (nHeight[y * size + xp] - nHeight[y * size + xm]) * strength;
      const dy = (nHeight[yp * size + x] - nHeight[ym * size + x]) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      nImg.data[i] = Math.floor(((-dx / len) * 0.5 + 0.5) * 255);
      nImg.data[i + 1] = Math.floor(((-dy / len) * 0.5 + 0.5) * 255);
      nImg.data[i + 2] = Math.floor(((1 / len) * 0.5 + 0.5) * 255);
      nImg.data[i + 3] = 255;
    }
  }
  nctx.putImageData(nImg, 0, 0);

  const albedo = configureColorTex(c, false);
  const normal = new THREE.CanvasTexture(nc);
  normal.wrapS = THREE.ClampToEdgeWrapping;
  normal.wrapT = THREE.ClampToEdgeWrapping;
  normal.anisotropy = 8;

  return { albedo, normal };
}

function createOakLeafAlpha(): THREE.CanvasTexture {
  const size = 256;
  const [c, ctx] = makeCanvas(size);
  ctx.clearRect(0, 0, size, size);
  const rng = seededRand(5051);

  // Fine branching dark twigs radiating from center
  ctx.strokeStyle = '#3a2b1c';
  ctx.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + rng() * 0.4;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(size * 0.5, size * 0.55);
    ctx.quadraticCurveTo(
      size * 0.5 + Math.cos(a) * 42,
      size * 0.5 + Math.sin(a) * 42,
      size * 0.5 + Math.cos(a) * 86,
      size * 0.5 + Math.sin(a) * 86
    );
    ctx.stroke();
  }

  // 42 rich overlapping broadleaf oak/beech leaves with midribs
  const palettes = [
    [62, 102, 38],
    [82, 126, 46],
    [104, 144, 54],
    [52, 86, 34],
    [122, 152, 62],
  ];

  for (let i = 0; i < 42; i++) {
    const dist = Math.sqrt(rng()) * 90;
    const ang = rng() * Math.PI * 2;
    const lx = size * 0.5 + Math.cos(ang) * dist;
    const ly = size * 0.5 + Math.sin(ang) * dist;
    const rot = ang + (rng() - 0.5) * 1.1;
    const rx = 20 + rng() * 14;
    const ry = 11 + rng() * 7;
    const [r, g, b] = palettes[Math.floor(rng() * palettes.length)];
    const brighten = 1 + (1 - ly / size) * 0.25;

    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(rot);
    ctx.fillStyle = `rgb(${Math.min(255, r * brighten)},${Math.min(255, g * brighten)},${Math.min(255, b * brighten)})`;
    ctx.beginPath();
    ctx.moveTo(-rx, 0);
    ctx.bezierCurveTo(-rx * 0.5, -ry * 1.35, rx * 0.55, -ry * 1.1, rx, 0);
    ctx.bezierCurveTo(rx * 0.55, ry * 1.1, -rx * 0.5, ry * 1.35, -rx, 0);
    ctx.closePath();
    ctx.fill();

    // Subtle sunlit midrib vein
    ctx.strokeStyle = `rgba(175,205,112,0.35)`;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-rx * 0.8, 0);
    ctx.lineTo(rx * 0.8, 0);
    ctx.stroke();
    ctx.restore();
  }

  return configureColorTex(c, false);
}

function createPineBoughAlpha(): THREE.CanvasTexture {
  const size = 256;
  const [c, ctx] = makeCanvas(size);
  ctx.clearRect(0, 0, size, size);
  const rng = seededRand(6062);

  // Fan of conifer twigs & hundreds of painted pine needles
  const branches = 9;
  for (let b = 0; b < branches; b++) {
    const t = b / (branches - 1);
    const baseAngle = -Math.PI * 0.92 + t * Math.PI * 0.84;
    const len = 85 + (1 - Math.abs(t - 0.5) * 1.8) * 95;
    const sx = size * 0.5;
    const sy = size * 0.88;
    const ex = sx + Math.cos(baseAngle) * len;
    const ey = sy + Math.sin(baseAngle) * len;

    // Needles along twig
    const steps = 26;
    for (let s = 2; s < steps; s++) {
      const f = s / steps;
      const nx = sx + (ex - sx) * f;
      const ny = sy + (ey - sy) * f;
      const nLen = (16 + rng() * 14) * (1 - f * 0.35);
      for (const side of [-1, 1]) {
        const na = baseAngle + side * (0.65 + rng() * 0.35);
        const shade = 0.72 + f * 0.42 + rng() * 0.16;
        ctx.strokeStyle = `rgb(${Math.floor(38 * shade)},${Math.floor(78 * shade)},${Math.floor(42 * shade)})`;
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(nx, ny);
        ctx.lineTo(nx + Math.cos(na) * nLen, ny + Math.sin(na) * nLen);
        ctx.stroke();
      }
    }

    ctx.strokeStyle = '#3f2e1f';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(ex, ey);
    ctx.stroke();
  }

  return configureColorTex(c, false);
}

function createMeadowGrassAlpha(): THREE.CanvasTexture {
  const size = 256;
  const [c, ctx] = makeCanvas(size);
  ctx.clearRect(0, 0, size, size);
  const rng = seededRand(7073);

  // 24 slender curved blades rooted firmly at bottom (y = size)
  for (let i = 0; i < 24; i++) {
    const bx = 24 + rng() * (size - 48);
    const height = 105 + rng() * 125;
    const sway = (rng() - 0.5) * 85;
    const width = 6 + rng() * 7;

    const grad = ctx.createLinearGradient(bx, size, bx + sway, size - height);
    grad.addColorStop(0, '#5a7836');
    grad.addColorStop(0.45, '#729442');
    grad.addColorStop(1, rng() < 0.3 ? '#abc262' : '#94b352');

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(bx - width * 0.5, size);
    ctx.quadraticCurveTo(bx + sway * 0.35 - width * 0.3, size - height * 0.55, bx + sway, size - height);
    ctx.quadraticCurveTo(bx + sway * 0.35 + width * 0.3, size - height * 0.55, bx + width * 0.5, size);
    ctx.closePath();
    ctx.fill();

    // Occasional dainty cream/gold wildflower bud at tip
    if (rng() < 0.14) {
      ctx.fillStyle = rng() < 0.5 ? '#f5ecd2' : '#f2cf66';
      ctx.beginPath();
      ctx.arc(bx + sway, size - height + 4, 5.5 + rng() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  return configureColorTex(c, false);
}

export function createProceduralTextures(): ProceduralTextureSet {
  const grass = createGrassTextures();
  const rock = createRockTextures();
  const sand = createSandRoadTextures();
  const arch = createArchitectureAtlas();

  // Crisp high-res dual-wave water normal map (512x512)
  const wSize = 512;
  const wH = new Float32Array(wSize * wSize);
  for (let y = 0; y < wSize; y++) {
    const v = y / wSize;
    for (let x = 0; x < wSize; x++) {
      const u = x / wSize;
      const waveA = Math.sin((u * 4 + v * 2) * Math.PI * 2) * 0.28 + Math.cos((u * 3 - v * 5) * Math.PI * 2) * 0.22;
      const f1 = periodicFbm(u, v, 10, 4, 191) * 0.65;
      const f2 = periodicNoise(u * 36, v * 36, 36, 293) * 0.2;
      wH[y * wSize + x] = waveA + f1 + f2;
    }
  }
  const waterNormal = buildNormalFromHeight(wH, wSize, 2.8);
  waterNormal.repeat.set(16, 16);

  // Soft radial glow sprite for particles
  const [pgCanvas, pgCtx] = makeCanvas(64);
  const grad = pgCtx.createRadialGradient(32, 32, 2, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.72)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  pgCtx.fillStyle = grad;
  pgCtx.fillRect(0, 0, 64, 64);
  const particleGlow = new THREE.CanvasTexture(pgCanvas);

  return {
    terrainBump: grass.normal,
    grassAlbedo: grass.albedo,
    grassNormal: grass.normal,
    rockAlbedo: rock.albedo,
    rockNormal: rock.normal,
    sandRoadAlbedo: sand.albedo,
    sandRoadNormal: sand.normal,
    architectureAlbedo: arch.albedo,
    architectureNormal: arch.normal,
    oakLeafAlpha: createOakLeafAlpha(),
    pineBoughAlpha: createPineBoughAlpha(),
    meadowGrassAlpha: createMeadowGrassAlpha(),
    waterNormal,
    particleGlow,
  };
}
