import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

/**
 * Silky-smooth orbital camera rig supporting:
 *  - Free damped OrbitControls anywhere in the Solar System
 *  - Seamless real-time lock-on tracking of moving planets & moons
 *  - Hero three-quarter sunlit + terminator framing when flying to any body
 *  - Automatic user-interruptible transitions
 */
export class CameraRig {
  constructor(camera, domElement) {
    this.camera = camera;
    this.controls = new OrbitControls(camera, domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.065;
    this.controls.rotateSpeed = 0.65;
    this.controls.zoomSpeed = 0.95;
    this.controls.panSpeed = 0.7;
    this.controls.minDistance = 0.35;
    this.controls.maxDistance = 680;

    this.trackedTarget = null; // { id, getWorldPosition(vec), getRadius() }
    this.lastTrackedPos = new THREE.Vector3();
    this.hasLastPos = false;

    // Active smooth flight state
    this.flight = null;

    // Cancel automatic flight gently if user grabs the camera mid-flight
    this.controls.addEventListener('start', () => {
      if (this.flight && !this.flight.lockedByTour) {
        this.flight = null;
      }
    });

    // Initial hero panorama view of the entire Solar System
    this.camera.position.set(62, 68, 128);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  /**
   * Compute a dramatic hero camera offset relative to a body so the user sees
   * ~65% sunlit hemisphere + crisp twilight terminator (city lights on Earth, planet shadow on Saturn's rings!).
   */
  computeHeroOffset(bodyPos, radius, distanceMultiplier = 3.8, elevation = 0.24) {
    const dist = Math.max(radius * distanceMultiplier, 1.05);

    // Direction from body toward Sun (0,0,0)
    const toSun = bodyPos.lengthSq() > 0.01
      ? bodyPos.clone().negate().normalize()
      : new THREE.Vector3(0.7, 0.2, 0.7).normalize();

    // Rotate ~48° sideways from Sun line for dramatic phase-angle lighting
    const sideAngle = 0.84; // radians (~48 deg)
    const up = new THREE.Vector3(0, 1, 0);
    const viewDir = toSun.clone().applyAxisAngle(up, sideAngle);
    viewDir.y = elevation;
    viewDir.normalize();

    return viewDir.multiplyScalar(dist);
  }

  flyToBody(targetDescriptor, { distanceMultiplier = 3.8, elevation = 0.24, duration = 1.65, lockedByTour = false } = {}) {
    const pos = new THREE.Vector3();
    targetDescriptor.getWorldPosition(pos);
    const radius = targetDescriptor.getRadius();

    this.trackedTarget = targetDescriptor;
    this.lastTrackedPos.copy(pos);
    this.hasLastPos = true;

    this.controls.minDistance = Math.max(0.28, radius * 1.38);

    const endOffset = this.computeHeroOffset(pos, radius, distanceMultiplier, elevation);
    this.flight = {
      startTime: performance.now(),
      durationMs: duration * 1000,
      startCamPos: this.camera.position.clone(),
      startTarget: this.controls.target.clone(),
      endOffset,
      toOverview: false,
      lockedByTour,
    };
  }

  flyToCloseOrbit(targetDescriptor) {
    this.flyToBody(targetDescriptor, {
      distanceMultiplier: targetDescriptor.id === 'saturn' ? 3.2 : 2.35,
      elevation: targetDescriptor.id === 'saturn' ? 0.28 : 0.14,
      duration: 1.2,
    });
  }

  flyToOverview({ realisticScale = false, duration = 1.8, lockedByTour = false } = {}) {
    this.trackedTarget = null;
    this.hasLastPos = false;
    this.controls.minDistance = 2.0;

    const scale = realisticScale ? 1.85 : 1.0;
    this.flight = {
      startTime: performance.now(),
      durationMs: duration * 1000,
      startCamPos: this.camera.position.clone(),
      startTarget: this.controls.target.clone(),
      endCamPos: new THREE.Vector3(64 * scale, 72 * scale, 134 * scale),
      endTarget: new THREE.Vector3(0, 0, 0),
      toOverview: true,
      lockedByTour,
    };
  }

  update() {
    const currentPos = new THREE.Vector3();

    // 1. Apply tracked body's frame-to-frame orbital displacement so camera moves with it smoothly
    if (this.trackedTarget) {
      this.trackedTarget.getWorldPosition(currentPos);
      if (this.hasLastPos && !this.flight) {
        const delta = currentPos.clone().sub(this.lastTrackedPos);
        this.camera.position.add(delta);
        this.controls.target.add(delta);
      }
      this.lastTrackedPos.copy(currentPos);
      this.hasLastPos = true;
    }

    // 2. Active ease-out camera transition
    if (this.flight) {
      const elapsed = performance.now() - this.flight.startTime;
      const t = Math.min(1, elapsed / this.flight.durationMs);
      // Quintic ease-in-out for cinema-grade camera motion
      const ease = t < 0.5
        ? 16 * t * t * t * t * t
        : 1 - Math.pow(-2 * t + 2, 5) / 2;

      if (this.flight.toOverview) {
        this.camera.position.lerpVectors(this.flight.startCamPos, this.flight.endCamPos, ease);
        this.controls.target.lerpVectors(this.flight.startTarget, this.flight.endTarget, ease);
      } else if (this.trackedTarget) {
        const endTarget = currentPos;
        const endCamPos = currentPos.clone().add(this.flight.endOffset);
        this.camera.position.lerpVectors(this.flight.startCamPos, endCamPos, ease);
        this.controls.target.lerpVectors(this.flight.startTarget, endTarget, ease);
      }

      if (t >= 1) {
        this.flight = null;
      }
    }

    this.controls.update();
  }
}
