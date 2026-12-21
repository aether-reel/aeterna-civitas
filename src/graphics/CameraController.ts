import * as THREE from 'three';
import { HALF_WORLD } from '../core/Config';
import { clamp, lerp } from '../core/MathUtils';
import { TerrainData } from '../sim/TerrainData';

export class CameraController {
  public readonly camera: THREE.PerspectiveCamera;
  public readonly target = new THREE.Vector3(-56, 2.4, 54);
  private desiredTarget = new THREE.Vector3(-56, 2.4, 54);
  private yaw = Math.PI * 0.25;
  private desiredYaw = Math.PI * 0.25;
  private distance = 34;
  private desiredDistance = 34;
  private pitch = 0.56;

  private readonly keys = new Set<string>();
  private isDraggingPan = false;
  private isRightDown = false;
  private isDraggingRotate = false;
  private rightStartX = 0;
  private rightStartY = 0;
  private lastMouseX = 0;
  private lastMouseY = 0;
  private boundEl: HTMLElement;

  constructor(camera: THREE.PerspectiveCamera, domElement: HTMLElement) {
    this.camera = camera;
    this.boundEl = domElement;
    this.applyImmediate();

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    domElement.addEventListener('wheel', this.onWheel, { passive: false });
    domElement.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.boundEl.removeEventListener('wheel', this.onWheel);
    this.boundEl.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.boundEl.style.cursor = '';
  }

  private onBlur = (): void => {
    this.isDraggingPan = false;
    this.isRightDown = false;
    this.isDraggingRotate = false;
    this.keys.clear();
    this.boundEl.style.cursor = '';
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 1.12 : 0.89;
    this.desiredDistance = clamp(this.desiredDistance * factor, 8.5, 125);
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (e.button === 1 || (e.button === 0 && this.keys.has('Space'))) {
      this.isDraggingPan = true;
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
    } else if (e.button === 2) {
      this.isRightDown = true;
      this.isDraggingRotate = false;
      this.rightStartX = e.clientX;
      this.rightStartY = e.clientY;
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.isDraggingPan) {
      const dx = e.clientX - this.lastMouseX;
      const dy = e.clientY - this.lastMouseY;
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
      this.panByScreenDelta(-dx, -dy);
      return;
    }

    if (this.isRightDown) {
      if (!this.isDraggingRotate) {
        if (Math.hypot(e.clientX - this.rightStartX, e.clientY - this.rightStartY) > 10) {
          this.isDraggingRotate = true;
          this.lastMouseX = e.clientX;
          this.lastMouseY = e.clientY;
          this.boundEl.style.cursor = 'grabbing';
        }
        return;
      }
      const dx = e.clientX - this.lastMouseX;
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
      this.desiredYaw -= dx * 0.0065;
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (e.button === 2) {
      this.isRightDown = false;
      this.isDraggingRotate = false;
      this.boundEl.style.cursor = '';
    } else {
      this.isDraggingPan = false;
    }
  };

  public panByScreenDelta(dx: number, dy: number): void {
    const scale = this.distance * 0.0022;
    const forwardX = -Math.sin(this.yaw);
    const forwardZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);
    this.desiredTarget.x += (rightX * dx - forwardX * dy) * scale;
    this.desiredTarget.z += (rightZ * dx - forwardZ * dy) * scale;
    this.clampDesired();
  }

  public jumpTo(x: number, z: number): void {
    this.desiredTarget.x = clamp(x, -HALF_WORLD + 8, HALF_WORLD - 8);
    this.desiredTarget.z = clamp(z, -HALF_WORLD + 8, HALF_WORLD - 8);
  }

  public getViewportGroundCorners(): Array<{ x: number; z: number }> {
    const halfSpan = this.distance * 0.56;
    const fx = -Math.sin(this.yaw) * halfSpan;
    const fz = -Math.cos(this.yaw) * halfSpan;
    const rx = Math.cos(this.yaw) * halfSpan * 1.25;
    const rz = -Math.sin(this.yaw) * halfSpan * 1.25;
    return [
      { x: this.target.x + fx - rx, z: this.target.z + fz - rz },
      { x: this.target.x + fx + rx, z: this.target.z + fz + rz },
      { x: this.target.x - fx + rx, z: this.target.z - fz + rz },
      { x: this.target.x - fx - rx, z: this.target.z - fz - rz },
    ];
  }

  private clampDesired(): void {
    const lim = HALF_WORLD - 10;
    this.desiredTarget.x = clamp(this.desiredTarget.x, -lim, lim);
    this.desiredTarget.z = clamp(this.desiredTarget.z, -lim, lim);
  }

  public update(dt: number, terrain: TerrainData, cinematicOrbit = false): void {
    if (cinematicOrbit) {
      this.desiredYaw += dt * 0.08;
    } else {
      const panSpeed = this.distance * 1.15 * dt;
      const forwardX = -Math.sin(this.yaw);
      const forwardZ = -Math.cos(this.yaw);
      const rightX = Math.cos(this.yaw);
      const rightZ = -Math.sin(this.yaw);

      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) {
        this.desiredTarget.x += forwardX * panSpeed;
        this.desiredTarget.z += forwardZ * panSpeed;
      }
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) {
        this.desiredTarget.x -= forwardX * panSpeed;
        this.desiredTarget.z -= forwardZ * panSpeed;
      }
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) {
        this.desiredTarget.x -= rightX * panSpeed;
        this.desiredTarget.z -= rightZ * panSpeed;
      }
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) {
        this.desiredTarget.x += rightX * panSpeed;
        this.desiredTarget.z += rightZ * panSpeed;
      }
      if (this.keys.has('KeyQ')) this.desiredYaw += dt * 1.5;
      if (this.keys.has('KeyE')) this.desiredYaw -= dt * 1.5;
    }
    this.clampDesired();

    const smooth = 1 - Math.exp(-dt * 10);
    const yawSmooth = 1 - Math.exp(-dt * 16);
    this.target.x = lerp(this.target.x, this.desiredTarget.x, smooth);
    this.target.z = lerp(this.target.z, this.desiredTarget.z, smooth);
    const groundY = Math.max(0, terrain.getHeightAt(this.target.x, this.target.z));
    this.target.y = lerp(this.target.y, groundY + 1.0, smooth);
    this.yaw = lerp(this.yaw, this.desiredYaw, yawSmooth);
    this.distance = lerp(this.distance, this.desiredDistance, smooth);
    // Dynamic zoom-coupled panoramic pitch (Anno 1800 / Manor Lords style)
    const zoomT = clamp((this.distance - 9.5) / (95 - 9.5), 0, 1);
    const targetPitch = lerp(0.36, 0.76, zoomT);
    this.pitch = lerp(this.pitch, targetPitch, smooth);

    this.applyImmediate();
  }

  private applyImmediate(): void {
    const horiz = Math.cos(this.pitch) * this.distance;
    const vert = Math.sin(this.pitch) * this.distance;
    this.camera.position.set(
      this.target.x + Math.sin(this.yaw) * horiz,
      this.target.y + vert,
      this.target.z + Math.cos(this.yaw) * horiz
    );
    this.camera.lookAt(this.target);
  }
}
