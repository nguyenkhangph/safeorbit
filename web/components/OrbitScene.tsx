"use client";
/**
 * Three.js "trust orbit".
 *
 *  - variant "hero": the landing scene. The Parent glows at the center, family
 *    members orbit on a tilted ring, and a red stranger keeps approaching the
 *    orbit and getting pushed back out. Tilts toward the pointer.
 *  - variant "ambient": a calm full-screen background (rings + drifting dust).
 *
 * Accessibility / cost: respects prefers-reduced-motion (renders one still
 * frame), pauses when the tab is hidden, caps pixel ratio, and renders
 * nothing if WebGL is unavailable (callers keep an SVG fallback).
 */
import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";

const COBALT = 0x2448c7;
const BUTTER = 0xe0b23a;
const AMBER = 0xd98a00;
const ALARM = 0xc8102e;

function labelSprite(text: string, color: string, bg: string, size = 128): THREE.Sprite {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  g.fillStyle = bg;
  g.beginPath();
  g.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = color;
  g.font = `700 ${text.length > 2 ? size * 0.3 : size * 0.44}px "Atkinson Hyperlegible", system-ui, sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, size / 2, size / 2 + size * 0.03);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
  s.renderOrder = 10;
  return s;
}

function ring(radius: number, color: number, opacity: number, tube = 0.012) {
  return new THREE.Mesh(
    new THREE.TorusGeometry(radius, tube, 12, 220),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity }),
  );
}

let dotTexture: THREE.Texture | null = null;
function dot(): THREE.Texture {
  if (dotTexture) return dotTexture;
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.6, "rgba(255,255,255,0.8)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  dotTexture = new THREE.CanvasTexture(c);
  return dotTexture;
}

function dust(count: number, spread: number, color: number, size: number, opacity: number, maxZ = 2) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const r = spread * Math.cbrt(Math.random());
    const t = Math.random() * Math.PI * 2;
    const p = Math.acos(2 * Math.random() - 1);
    pos[i * 3] = r * Math.sin(p) * Math.cos(t);
    pos[i * 3 + 1] = r * Math.sin(p) * Math.sin(t) * 0.6;
    pos[i * 3 + 2] = Math.min(r * Math.cos(p), maxZ);
  }
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  return new THREE.Points(geo, new THREE.PointsMaterial({ color, size, map: dot(), alphaTest: 0.01, transparent: true, opacity, sizeAttenuation: true, depthWrite: false }));
}

export default function OrbitScene({ variant, className, fallback = null }: { variant: "hero" | "ambient"; className?: string; fallback?: React.ReactNode }) {
  const host = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
    } catch {
      setFailed(true);
      return;
    }
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, variant === "hero" ? 2 : 1.25));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor(0x000000, 0);
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(variant === "hero" ? 38 : 50, 1, 0.1, 100);
    camera.position.set(0, variant === "hero" ? 1.2 : 0.6, variant === "hero" ? 7.2 : 9);
    camera.lookAt(0, 0, 0);

    scene.add(new THREE.HemisphereLight(0xffffff, 0xcfe3da, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.4);
    key.position.set(3, 5, 4);
    scene.add(key);

    const world = new THREE.Group();
    scene.add(world);
    const disposables: Array<{ dispose(): void }> = [];
    const track = <T extends THREE.Object3D>(o: T): T => {
      o.traverse((n) => {
        const m = n as THREE.Mesh;
        if (m.geometry) disposables.push(m.geometry);
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (mat) (Array.isArray(mat) ? mat : [mat]).forEach((x) => {
          disposables.push(x);
          const map = (x as THREE.SpriteMaterial).map;
          if (map) disposables.push(map);
        });
      });
      return o;
    };

    type Sat = { obj: THREE.Object3D; radius: number; speed: number; phase: number; tilt: THREE.Group };
    const sats: Sat[] = [];
    let stranger: { obj: THREE.Object3D; ringFlash: THREE.Mesh } | null = null;

    if (variant === "hero") {
      const tilt = new THREE.Group();
      tilt.rotation.x = -1.18;
      tilt.rotation.y = 0.18;
      world.add(tilt);

      // Center: the Parent.
      const core = track(
        new THREE.Mesh(
          new THREE.SphereGeometry(0.62, 64, 64),
          new THREE.MeshPhysicalMaterial({ color: COBALT, roughness: 0.35, clearcoat: 0.6, emissive: COBALT, emissiveIntensity: 0.15 }),
        ),
      );
      world.add(core);
      const halo = track(new THREE.Mesh(new THREE.SphereGeometry(0.9, 48, 48), new THREE.MeshBasicMaterial({ color: BUTTER, transparent: true, opacity: 0.12 })));
      world.add(halo);
      const me = track(labelSprite("Mom", "#ffffff", "rgba(0,0,0,0)", 256));
      me.scale.set(0.95, 0.95, 1);
      world.add(me);

      // The trust orbit.
      const orbitR = 2.15;
      const main = track(ring(orbitR, COBALT, 0.55, 0.016));
      tilt.add(main);
      tilt.add(track(ring(orbitR + 0.32, COBALT, 0.14, 0.006)));
      tilt.add(track(ring(orbitR - 0.42, COBALT, 0.1, 0.006)));

      // Family on the orbit.
      const family: Array<[string, number]> = [["A", 0], ["E", 2.1], ["P", 4.2]];
      for (const [name, phase] of family) {
        const g = new THREE.Group();
        const ball = new THREE.Mesh(
          new THREE.SphereGeometry(0.26, 40, 40),
          new THREE.MeshPhysicalMaterial({ color: BUTTER, roughness: 0.3, clearcoat: 0.8 }),
        );
        g.add(ball);
        const lab = labelSprite(name, "#ffffff", "rgba(0,0,0,0)");
        lab.scale.set(0.42, 0.42, 1);
        g.add(lab);
        track(g);
        tilt.add(g);
        sats.push({ obj: g, radius: orbitR, speed: 0.22, phase, tilt });
      }

      // A stranger outside the orbit, repelled every time it gets close.
      const sg = new THREE.Group();
      const sBall = new THREE.Mesh(
        new THREE.SphereGeometry(0.24, 32, 32),
        new THREE.MeshPhysicalMaterial({ color: ALARM, roughness: 0.45, emissive: ALARM, emissiveIntensity: 0.25 }),
      );
      sg.add(sBall);
      const q = labelSprite("?", "#ffffff", "rgba(0,0,0,0)");
      q.scale.set(0.4, 0.4, 1);
      sg.add(q);
      track(sg);
      world.add(sg);
      const flash = track(ring(orbitR, ALARM, 0, 0.03));
      tilt.add(flash);
      stranger = { obj: sg, ringFlash: flash };

      world.add(track(dust(220, 4.2, COBALT, 0.045, 0.4, 1.5)));
      world.add(track(dust(36, 3.8, AMBER, 0.07, 0.65, 1.5)));
    } else {
      // Ambient background: a large, slow, off-center ring system.
      const tilt = new THREE.Group();
      tilt.position.set(2.6, 1.6, -2);
      tilt.rotation.set(-1.05, 0.35, 0);
      world.add(tilt);
      for (const [r, o] of [[3.2, 0.22], [4.3, 0.12], [5.6, 0.07]] as const) tilt.add(track(ring(r, COBALT, o, 0.01)));
      world.add(track(dust(200, 9, COBALT, 0.05, 0.18, 0)));
    }

    // Pointer parallax (hero only).
    const pointer = { x: 0, y: 0 };
    const onPointer = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      pointer.x = ((e.clientX - r.left) / r.width - 0.5) * 2;
      pointer.y = ((e.clientY - r.top) / r.height - 0.5) * 2;
    };
    if (variant === "hero") window.addEventListener("pointermove", onPointer, { passive: true });

    const resize = () => {
      const w = el.clientWidth || 1;
      const h = el.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    const timer = new THREE.Timer();
    let raf = 0;
    const frame = () => {
      timer.update();
      const t = timer.getElapsed();
      for (const s of sats) {
        const a = s.phase + t * s.speed;
        s.obj.position.set(Math.cos(a) * s.radius, Math.sin(a) * s.radius, 0);
        // keep sprites upright: counter the parent tilt for labels
        s.obj.rotation.set(-s.tilt.rotation.x, 0, 0);
      }
      if (stranger) {
        // Approach, touch the orbit, get pushed back out. 7s cycle.
        const cyc = (t % 7) / 7;
        const approach = cyc < 0.55 ? cyc / 0.55 : 1 - (cyc - 0.55) / 0.45;
        const ease = approach * approach * (3 - 2 * approach);
        const d = 3.3 - ease * 0.85;
        const ang = 2.55; // upper-left of the orbit
        stranger.obj.position.set(Math.cos(ang) * d, 0.9 + Math.sin(ang) * d * 0.28, -0.2);
        const hit = Math.max(0, 1 - Math.abs(cyc - 0.55) / 0.08);
        (stranger.ringFlash.material as THREE.MeshBasicMaterial).opacity = hit * 0.85;
      }
      if (variant === "hero") {
        world.rotation.y += (pointer.x * 0.25 - world.rotation.y) * 0.05;
        world.rotation.x += (pointer.y * 0.12 - world.rotation.x) * 0.05;
      } else {
        world.rotation.y = Math.sin(t * 0.05) * 0.08;
      }
      renderer.render(scene, camera);
    };
    const loop = () => {
      frame();
      raf = requestAnimationFrame(loop);
    };
    const start = () => {
      cancelAnimationFrame(raf);
      if (reduce) frame();
      else raf = requestAnimationFrame(loop);
    };
    const onVis = () => (document.hidden ? cancelAnimationFrame(raf) : start());
    document.addEventListener("visibilitychange", onVis);
    // Fonts may arrive after the first frame; one re-render keeps labels crisp.
    document.fonts?.ready.then(() => frame());
    start();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pointermove", onPointer);
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [variant]);

  if (failed) return <>{fallback}</>;
  return <div ref={host} className={className} aria-hidden="true" />;
}
