import React, { useRef, useEffect, useLayoutEffect } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const AUTOCLAVE = { length: 530, width: 79, height: 79, radius: 39.5 };
const SCALE_3D = 0.1;
const STATUS_COLORS = {
  critical: 0xDC2626, hot: 0x9333EA, cold_ramp: 0xF59E0B, hot_ramp: 0x8B5CF6, clean: 0x10B981,
};

function AutoclaveView3D({ tcPositions, parts, tcData, onTCClick, onPartClick }) {
  const containerRef = useRef(null);
  const sceneRef = useRef(new THREE.Scene());
  const rendererRef = useRef(null);
  const cameraRef = useRef(null);
  const controlsRef = useRef(null);
  const requestRef = useRef(null);

  // Object tracking refs
  const tcMeshesRef = useRef({});
  const partMeshesRef = useRef([]);
  const partExtrasRef = useRef([]);
  const tcSphereGeomRef = useRef(new THREE.SphereGeometry(0.8, 12, 12));

  // 1. ENGINE SETUP
  useLayoutEffect(() => {
    if (!containerRef.current) return;

    const width = containerRef.current.clientWidth;
    const height = containerRef.current.clientHeight;
    
    // Camera
    const camera = new THREE.PerspectiveCamera(60, width / height, 0.1, 2000);
    const centerX = (AUTOCLAVE.length * SCALE_3D) / 2;
    camera.position.set(centerX, 40, 60); // Higher vantage point
    cameraRef.current = camera;

    // Renderer
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setSize(width, height);
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setClearColor(0x0F172A, 1);
    
    containerRef.current.innerHTML = '';
    containerRef.current.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    // Controls
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.target.set(centerX, 0, 0);
    controlsRef.current = controls;

    // Lighting
    sceneRef.current.add(new THREE.AmbientLight(0xffffff, 0.7));
    const sun = new THREE.DirectionalLight(0xffffff, 0.8);
    sun.position.set(centerX, 100, 50);
    sceneRef.current.add(sun);

    // BUILD STATIC SCENE
    initStaticScene(sceneRef.current);

    const animate = () => {
      if (controlsRef.current) controlsRef.current.update();
      if (rendererRef.current) rendererRef.current.render(sceneRef.current, cameraRef.current);
      requestRef.current = requestAnimationFrame(animate);
    };
    requestRef.current = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(requestRef.current);
      if (rendererRef.current) rendererRef.current.dispose();
    };
  }, []);

  const initStaticScene = (scene) => {
    const len = AUTOCLAVE.length * SCALE_3D;
    const wid = AUTOCLAVE.width * SCALE_3D;

    // --- THE GRID ---
    // Divisions every 10 units (100 inches)
    const gridHelper = new THREE.GridHelper(len, 10, 0x475569, 0x1E293B);
    gridHelper.position.set(len / 2, 0, 0);
    scene.add(gridHelper);

    // Autoclave Shell (Transparent)
    const shellGeom = new THREE.CylinderGeometry(wid/2, wid/2, len, 32, 1, true, 0, Math.PI);
    const shellMat = new THREE.MeshBasicMaterial({ 
      color: 0x334155, 
      transparent: true, 
      opacity: 0.1, 
      side: THREE.DoubleSide 
    });
    const shell = new THREE.Mesh(shellGeom, shellMat);
    shell.rotation.z = Math.PI / 2;
    shell.position.set(len / 2, 0, 0);
    scene.add(shell);
  };

  // 2. DYNAMIC PARTS UPDATE
  useEffect(() => {
    const scene = sceneRef.current;
    partMeshesRef.current.forEach(m => { scene.remove(m); m.geometry.dispose(); m.material.dispose(); });
    partExtrasRef.current.forEach(e => scene.remove(e));
    partMeshesRef.current = [];
    partExtrasRef.current = [];

    parts.forEach((part, index) => {
      const w = (part.bounds.px + part.bounds.nx) * SCALE_3D;
      const d = (part.bounds.pz + part.bounds.nz) * SCALE_3D;
      const h = (part.bounds.height || 10) * SCALE_3D;
      const x = part.center.x * SCALE_3D;
      const z = (part.center.z - AUTOCLAVE.width / 2) * SCALE_3D;

      const box = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, d),
        new THREE.MeshPhongMaterial({ color: 0x3B82F6, transparent: true, opacity: 0.5 })
      );
      box.position.set(x, h / 2 + 0.1, z); // Slightly above grid
      box.userData.partIndex = index;
      scene.add(box);
      partMeshesRef.current.push(box);

      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(box.geometry),
        new THREE.LineBasicMaterial({ color: 0x60A5FA })
      );
      edges.position.copy(box.position);
      scene.add(edges);
      partExtrasRef.current.push(edges);
    });
  }, [parts]);

  // 3a. INCREMENTAL TC mesh updates when positions change
  useEffect(() => {
    const scene = sceneRef.current;
    const oldNames = new Set(Object.keys(tcMeshesRef.current));
    const newNames = new Set(Object.keys(tcPositions));

    // Remove meshes for TCs that no longer exist
    oldNames.forEach(name => {
      if (!newNames.has(name)) {
        const mesh = tcMeshesRef.current[name];
        scene.remove(mesh);
        mesh.material.dispose();
        delete tcMeshesRef.current[name];
      }
    });

    // Add or update meshes
    Object.entries(tcPositions).forEach(([name, pos]) => {
      const x = pos.x * SCALE_3D;
      const y = (pos.y || 0) * SCALE_3D + 0.8;
      const z = (pos.z - AUTOCLAVE.width / 2) * SCALE_3D;

      if (tcMeshesRef.current[name]) {
        // TC exists — just update position
        tcMeshesRef.current[name].position.set(x, y, z);
      } else {
        // New TC — create mesh
        const color = STATUS_COLORS[tcData?.[name]?.status] || 0x10B981;
        const sphere = new THREE.Mesh(
          tcSphereGeomRef.current,
          new THREE.MeshPhongMaterial({ color, emissive: color, emissiveIntensity: 0.4 })
        );
        sphere.position.set(x, y, z);
        scene.add(sphere);
        tcMeshesRef.current[name] = sphere;
      }
    });
  }, [tcPositions]);

  // 3b. UPDATE TC colors in-place when status data changes
  useEffect(() => {
    Object.entries(tcMeshesRef.current).forEach(([name, mesh]) => {
      const color = STATUS_COLORS[tcData?.[name]?.status] || 0x10B981;
      mesh.material.color.setHex(color);
      mesh.material.emissive.setHex(color);
    });
  }, [tcData]);

  return (
    <div 
      ref={containerRef} 
      style={{ 
        width: '100%', height: '100%', minHeight: '500px', 
        background: '#0F172A', position: 'relative' 
      }} 
    />
  );
}

export default AutoclaveView3D;