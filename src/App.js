import React, { useState, useRef, useEffect } from 'react';
import './App.css';
import AutoclaveView3D from './AutoclaveView3D';
import { useLiveData } from './useLiveData';

// ============================================
// AUTOCLAVE DIMENSIONS (inches)
// ============================================
const AUTOCLAVE = {
  length: 530,  // X axis
  width: 79,    // Z axis
  height: 79,   // Y axis (diameter)
};

const SCALE = 1.1; // pixels per inch

// Status colors
const STATUS_COLORS = {
  critical: { bg: '#DC2626', border: '#991B1B', text: '#FEE2E2' },
  hot: { bg: '#9333EA', border: '#6B21A8', text: '#F3E8FF' },
  cold_ramp: { bg: '#F59E0B', border: '#B45309', text: '#FEF3C7' },
  hot_ramp: { bg: '#8B5CF6', border: '#6D28D9', text: '#EDE9FE' },
  clean: { bg: '#10B981', border: '#047857', text: '#D1FAE5' },
};

// ============================================
// MAIN APP
// ============================================
function App() {
  const { liveData, connected: mqttConnected } = useLiveData();
  const [cureData, setCureData] = useState([]);
  const [cureSummaries, setCureSummaries] = useState([]);
  const [selectedCure, setSelectedCure] = useState(null);
  const [tcPositions, setTcPositions] = useState({});
  const [draggedTC, setDraggedTC] = useState(null);
  const [editModal, setEditModal] = useState(null);
  const [parts, setParts] = useState([]);
  const [editPartModal, setEditPartModal] = useState(null);
  const [nextPartNum, setNextPartNum] = useState(1);
  
  // Drawing new part mode
  const [drawingMode, setDrawingMode] = useState(false);
  const [drawingPart, setDrawingPart] = useState(null);

  // Template state
  const [templates, setTemplates] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('tc_templates') || '[]');
    } catch { return []; }
  });
  const [templateModal, setTemplateModal] = useState(null); // 'save' | 'load' | null
  const [templateName, setTemplateName] = useState('');

  // Part library state
  const [savedParts, setSavedParts] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('tc_part_library') || '[]');
    } catch { return []; }
  });
  const [loadPartModal, setLoadPartModal] = useState(false);

  const gridRef = useRef(null);

  const [saveStatus, setSaveStatus] = useState('');
  
  const currentCure = cureData.find(c => c.file === selectedCure);
  const tcList = Object.entries(currentCure?.tc_data || {});

  // API base URL
  const API_URL = 'http://localhost:5000/api';

  // Auto-save function (called whenever positions or parts change)
  const autoSave = async (newPositions, newParts) => {
    if (!currentCure) return;

    setSaveStatus('saving');

    const updatedCure = { ...currentCure };
    Object.keys(updatedCure.tc_data).forEach(tc => {
      updatedCure.tc_data[tc].position = newPositions[tc] || null;
    });
    updatedCure.parts = newParts;

    try {
      const response = await fetch(`${API_URL}/cures/${encodeURIComponent(updatedCure.file)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updatedCure),
      });

      if (!response.ok) throw new Error('Save failed');

      // Update local state
      setCureData(prev => prev.map(c => c.file === updatedCure.file ? updatedCure : c));

      setSaveStatus('saved');
      console.log('Auto-saved:', updatedCure.file);
      
      // Clear status after 2 seconds
      setTimeout(() => setSaveStatus(''), 2000);
    } catch (error) {
      console.error('Auto-save failed:', error);
      setSaveStatus('error');
      setTimeout(() => setSaveStatus(''), 3000);
    }
  };

  // Load JSON on mount
  useEffect(() => {
    loadCureData();
  }, []);

  // Load summaries on mount, then fetch the first cure in full
  const loadCureData = async () => {
    try {
      const response = await fetch(`${API_URL}/cures-summary`);
      if (!response.ok) throw new Error('API request failed');
      const summaries = await response.json();
      setCureSummaries(summaries);
      console.log(`Loaded ${summaries.length} cure summaries from API`);

      if (summaries.length > 0) {
        const cure = await fetchFullCure(summaries[0].file);
        if (cure) {
          setCureData([cure]);
          setSelectedCure(cure.file);
          initializePositions(cure);
        }
      }
    } catch (error) {
      console.error('Failed to load from API, using sample data:', error);
      const sampleData = getSampleData();
      setCureData(sampleData);
      setCureSummaries(sampleData.map(c => ({ file: c.file, date: c.date, tcs_total: c.tcs_total })));
      setSelectedCure(sampleData[0].file);
      initializePositions(sampleData[0]);
    }
  };

  // Fetch a single full cure record by filename
  const fetchFullCure = async (file) => {
    try {
      const response = await fetch(`${API_URL}/cures/${encodeURIComponent(file)}`);
      if (!response.ok) throw new Error('Fetch failed');
      return await response.json();
    } catch (error) {
      console.error(`Failed to fetch cure ${file}:`, error);
      return null;
    }
  };

  // Initialize positions from cure data
  const initializePositions = (cure) => {
    if (!cure?.tc_data) return;
    const positions = {};
    Object.entries(cure.tc_data).forEach(([tc, data]) => {
      if (data.position) {
        positions[tc] = data.position;
      }
    });
    setTcPositions(positions);
    setParts(cure.parts || []);
  };

  // When selected cure changes, fetch full data if not already loaded
  useEffect(() => {
    if (!selectedCure) return;

    const existing = cureData.find(c => c.file === selectedCure);
    if (existing) {
      initializePositions(existing);
    } else {
      fetchFullCure(selectedCure).then(cure => {
        if (cure) {
          setCureData(prev => [...prev, cure]);
          initializePositions(cure);
        }
      });
    }
  }, [selectedCure]);

  // Handle grid mouse down - start drawing part
  const handleGridMouseDown = (e) => {
    if (!gridRef.current) return;
    
    const rect = gridRef.current.getBoundingClientRect();
    const x = Math.round((e.clientX - rect.left) / SCALE);
    const z = Math.round((e.clientY - rect.top) / SCALE);
    
    const clampedX = Math.max(0, Math.min(AUTOCLAVE.length, x));
    const clampedZ = Math.max(0, Math.min(AUTOCLAVE.width, z));

    // Start drawing new part - first corner
    if (drawingMode) {
      setDrawingPart({
        startX: clampedX,
        startZ: clampedZ,
        endX: clampedX,
        endZ: clampedZ,
      });
    }
  };

  // Handle grid click for TC drop
  const handleGridClick = (e) => {
    if (!gridRef.current) return;
    
    const rect = gridRef.current.getBoundingClientRect();
    const x = Math.round((e.clientX - rect.left) / SCALE);
    const z = Math.round((e.clientY - rect.top) / SCALE);
    
    const clampedX = Math.max(0, Math.min(AUTOCLAVE.length, x));
    const clampedZ = Math.max(0, Math.min(AUTOCLAVE.width, z));

    // Handle TC drop
    if (draggedTC) {
      setEditModal({
        tc: draggedTC,
        x: clampedX,
        z: clampedZ,
        y: 0,
      });
      setDraggedTC(null);
      return;
    }
  };

  // Handle mouse move for drawing parts
  const handleGridMouseMove = (e) => {
    if (!gridRef.current || !drawingPart) return;
    
    const rect = gridRef.current.getBoundingClientRect();
    const x = Math.round((e.clientX - rect.left) / SCALE);
    const z = Math.round((e.clientY - rect.top) / SCALE);
    
    const clampedX = Math.max(0, Math.min(AUTOCLAVE.length, x));
    const clampedZ = Math.max(0, Math.min(AUTOCLAVE.width, z));

    setDrawingPart(prev => ({
      ...prev,
      endX: clampedX,
      endZ: clampedZ,
    }));
  };

  // Handle mouse up - finish drawing and open edit modal
  const handleGridMouseUp = () => {
    if (!drawingPart) return;
    
    // Calculate dimensions from two corners
    const minX = Math.min(drawingPart.startX, drawingPart.endX);
    const maxX = Math.max(drawingPart.startX, drawingPart.endX);
    const minZ = Math.min(drawingPart.startZ, drawingPart.endZ);
    const maxZ = Math.max(drawingPart.startZ, drawingPart.endZ);
    
    const width = maxX - minX;
    const height = maxZ - minZ;
    const centerX = Math.round(minX + width / 2);
    const centerZ = Math.round(minZ + height / 2);
    
    // Only create if dragged at least a little
    if (width >= 10 || height >= 5) {
      const newPartIndex = parts.length;
      const halfWidth = Math.round(width / 2);
      const halfHeight = Math.round(height / 2);
      
      const newPart = {
        name: `Part ${nextPartNum}`,
        center: { x: centerX, z: centerZ },
        bounds: {
          px: halfWidth,
          nx: halfWidth,
          pz: halfHeight,
          nz: halfHeight,
          height: 10,
        }
      };
      
      const newParts = [...parts, newPart];
      setParts(newParts);
      setNextPartNum(prev => prev + 1);
      
      // Auto-save
      autoSave(tcPositions, newParts);
      
      // Open edit modal for the new part
      setEditPartModal({
        index: newPartIndex,
        name: newPart.name,
        x: newPart.center.x,
        z: newPart.center.z,
        px: newPart.bounds.px,
        nx: newPart.bounds.nx,
        pz: newPart.bounds.pz,
        nz: newPart.bounds.nz,
        height: newPart.bounds.height,
      });
    }
    
    setDrawingPart(null);
    setDrawingMode(false);
  };

  // Confirm TC position (with auto-save)
  const confirmPosition = () => {
    if (!editModal) return;
    const newPositions = {
      ...tcPositions,
      [editModal.tc]: { x: editModal.x, z: editModal.z, y: editModal.y }
    };
    setTcPositions(newPositions);
    setEditModal(null);
    
    // Auto-save
    autoSave(newPositions, parts);
  };

  // Remove TC position (with auto-save)
  const removePosition = () => {
    if (!editModal) return;
    const newPositions = { ...tcPositions };
    delete newPositions[editModal.tc];
    setTcPositions(newPositions);
    setEditModal(null);
    
    // Auto-save
    autoSave(newPositions, parts);
  };

  // Edit existing part (with auto-save)
  const confirmEditPart = () => {
    if (editPartModal === null) return;
    const newParts = parts.map((p, i) => 
      i === editPartModal.index ? {
        name: editPartModal.name,
        center: { x: editPartModal.x, z: editPartModal.z },
        bounds: {
          px: editPartModal.px,
          nx: editPartModal.nx,
          pz: editPartModal.pz,
          nz: editPartModal.nz,
          height: editPartModal.height,
        }
      } : p
    );
    setParts(newParts);
    setEditPartModal(null);
    
    // Auto-save
    autoSave(tcPositions, newParts);
  };

  // Remove part (with auto-save)
  const removePart = (index) => {
    const newParts = parts.filter((_, i) => i !== index);
    setParts(newParts);
    
    // Auto-save
    autoSave(tcPositions, newParts);
  };

  // Save data to API
  const saveData = async () => {
    if (!currentCure) return;

    const updatedCure = { ...currentCure };
    Object.keys(updatedCure.tc_data).forEach(tc => {
      updatedCure.tc_data[tc].position = tcPositions[tc] || null;
    });
    updatedCure.parts = parts;

    try {
      const response = await fetch(`${API_URL}/cures/${encodeURIComponent(updatedCure.file)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updatedCure),
      });

      if (!response.ok) throw new Error('Save failed');

      // Update local state
      setCureData(prev => prev.map(c => c.file === updatedCure.file ? updatedCure : c));

      alert('✅ Saved successfully!');
      console.log('Saved to API:', updatedCure.file);
    } catch (error) {
      console.error('Failed to save to API:', error);
      
      // Fallback: download JSON
      const blob = new Blob([JSON.stringify(updatedCure, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${updatedCure.file}.json`;
      a.click();
      URL.revokeObjectURL(url);
      
      alert('⚠️ API save failed. Downloaded JSON file instead.');
    }
  };

  // Save templates to localStorage whenever they change
  const persistTemplates = (newTemplates) => {
    setTemplates(newTemplates);
    localStorage.setItem('tc_templates', JSON.stringify(newTemplates));
  };

  // Save current layout as template
  const saveTemplate = () => {
    if (!templateName.trim()) return;
    const template = {
      name: templateName.trim(),
      date: new Date().toISOString(),
      positions: { ...tcPositions },
      parts: parts.map(p => ({ ...p })),
    };
    const existing = templates.findIndex(t => t.name === template.name);
    const newTemplates = [...templates];
    if (existing >= 0) {
      newTemplates[existing] = template;
    } else {
      newTemplates.push(template);
    }
    persistTemplates(newTemplates);
    setTemplateName('');
    setTemplateModal(null);
    setSaveStatus('saved');
    setTimeout(() => setSaveStatus(''), 2000);
  };

  // Load template into current cure
  const loadTemplate = (template) => {
    setTcPositions(template.positions || {});
    setParts(template.parts || []);
    autoSave(template.positions || {}, template.parts || []);
    setTemplateModal(null);
  };

  // Delete a template
  const deleteTemplate = (index) => {
    const newTemplates = templates.filter((_, i) => i !== index);
    persistTemplates(newTemplates);
  };

  // Part library functions
  const persistSavedParts = (newSavedParts) => {
    setSavedParts(newSavedParts);
    localStorage.setItem('tc_part_library', JSON.stringify(newSavedParts));
  };

  const savePartToLibrary = (part) => {
    const entry = {
      name: part.name,
      date: new Date().toISOString(),
      bounds: { ...part.bounds },
    };
    const existing = savedParts.findIndex(p => p.name === entry.name);
    const updated = [...savedParts];
    if (existing >= 0) {
      updated[existing] = entry;
    } else {
      updated.push(entry);
    }
    persistSavedParts(updated);
    setSaveStatus('saved');
    setTimeout(() => setSaveStatus(''), 2000);
  };

  const loadPartFromLibrary = (savedPart) => {
    const centerX = Math.round(AUTOCLAVE.length / 2);
    const centerZ = Math.round(AUTOCLAVE.width / 2);
    const newPart = {
      name: savedPart.name,
      center: { x: centerX, z: centerZ },
      bounds: { ...savedPart.bounds },
    };
    const newParts = [...parts, newPart];
    setParts(newParts);
    setNextPartNum(prev => prev + 1);
    autoSave(tcPositions, newParts);
    setLoadPartModal(false);

    // Open edit modal so user can position it
    setEditPartModal({
      index: newParts.length - 1,
      name: newPart.name,
      x: newPart.center.x,
      z: newPart.center.z,
      px: newPart.bounds.px,
      nx: newPart.bounds.nx,
      pz: newPart.bounds.pz,
      nz: newPart.bounds.nz,
      height: newPart.bounds.height,
    });
  };

  const deletePartFromLibrary = (index) => {
    const updated = savedParts.filter((_, i) => i !== index);
    persistSavedParts(updated);
  };

  // Get TC color
  const getTCColor = (tc) => {
    const data = currentCure?.tc_data[tc];
    return STATUS_COLORS[data?.status] || STATUS_COLORS.clean;
  };

  // Stats
  const placedCount = Object.keys(tcPositions).length;
  const totalCount = tcList.length;

  return (
    <div className="app">
      {/* Header */}
      <header className="header">
        <div className="header-left">
          <h1 className="title">TC Placement</h1>
          <span className="subtitle">Autoclave Cure Analysis</span>
          <span
            className="mqtt-status"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              marginLeft: '16px',
              padding: '2px 10px',
              borderRadius: '12px',
              fontSize: '12px',
              fontWeight: 600,
              backgroundColor: mqttConnected ? '#065F46' : '#7F1D1D',
              color: mqttConnected ? '#6EE7B7' : '#FCA5A5',
            }}
          >
            <span style={{
              width: '8px',
              height: '8px',
              borderRadius: '50%',
              backgroundColor: mqttConnected ? '#10B981' : '#EF4444',
            }} />
            {mqttConnected
              ? `LIVE${liveData['1']?.status ? ' - ' + liveData['1'].status : ''}`
              : 'OFFLINE'}
          </span>
        </div>
        <div className="header-right">
          <select
            className="select"
            value={selectedCure || ''}
            onChange={(e) => setSelectedCure(e.target.value)}
          >
            {cureSummaries.map((cure) => (
              <option key={cure.file} value={cure.file}>{cure.file} — {cure.date}</option>
            ))}
          </select>
          
          {/* Auto-save status indicator */}
          <div className={`save-status ${saveStatus}`}>
            {saveStatus === 'saving' && '💾 Saving...'}
            {saveStatus === 'saved' && '✅ Saved'}
            {saveStatus === 'error' && '❌ Save failed'}
            {saveStatus === '' && '● Auto-save on'}
          </div>
          
          {/* Template buttons */}
          <button className="btn btn-primary" onClick={() => { setTemplateModal('save'); setTemplateName(''); }}>
            Save Layout
          </button>
          <button className="btn btn-secondary" onClick={() => setTemplateModal('load')}>
            Load Layout
          </button>

          {/* Manual save as backup */}
          <button className="btn btn-secondary" onClick={saveData}>
            📥 Export
          </button>
        </div>
      </header>

      {/* Stats Bar */}
      <div className="stats-bar">
        <div className="stat">
          <span className="stat-value">{currentCure?.tcs_total || 0}</span>
          <span className="stat-label">TCs</span>
        </div>
        <div className="stat">
          <span className="stat-value cold">{currentCure?.total_cold_events || 0}</span>
          <span className="stat-label">Cold Events</span>
        </div>
        <div className="stat">
          <span className="stat-value hot">{currentCure?.total_hot_events || 0}</span>
          <span className="stat-label">Hot Events</span>
        </div>
        <div className="stat">
          <span className="stat-value">{currentCure?.avg_spread || 0}°</span>
          <span className="stat-label">Avg Spread</span>
        </div>
        <div className="stat">
          <span className="stat-value">{currentCure?.setpoint || 0}°F</span>
          <span className="stat-label">Setpoint</span>
        </div>
        <div className="stat">
          <span className="stat-value">{placedCount}/{totalCount}</span>
          <span className="stat-label">Placed</span>
        </div>
      </div>

      {/* Main Content */}
      <div className="main">
        {/* TC Sidebar */}
        <aside className="sidebar">
          <h2 className="sidebar-title">Thermocouples</h2>
          <p className="sidebar-hint">Drag onto grid to place</p>
          
          <div className="tc-list">
            {tcList
              .sort((a, b) => {
                const order = { critical: 0, hot: 1, cold_ramp: 2, hot_ramp: 3, clean: 4 };
                return (order[a[1].status] || 4) - (order[b[1].status] || 4);
              })
              .map(([tc, data]) => {
                const colors = getTCColor(tc);
                const isPlaced = !!tcPositions[tc];
                
                return (
                  <div
                    key={tc}
                    draggable
                    onDragStart={() => setDraggedTC(tc)}
                    onDragEnd={() => setDraggedTC(null)}
                    className={`tc-card ${isPlaced ? 'placed' : ''}`}
                    style={{
                      backgroundColor: colors.bg,
                      borderColor: colors.border,
                    }}
                  >
                    <div className="tc-card-header">
                      <span className="tc-name" style={{ color: colors.text }}>{tc}</span>
                      {isPlaced && <span className="checkmark">✓</span>}
                    </div>
                    <div className="tc-card-stats" style={{ color: colors.text }}>
                      <span>{data.avg_dev > 0 ? '+' : ''}{data.avg_dev.toFixed(1)}° avg</span>
                      <span style={{ opacity: 0.8 }}>{data.status}</span>
                    </div>
                    {isPlaced && (
                      <div className="tc-card-pos" style={{ color: colors.text }}>
                        ({tcPositions[tc].x}, {tcPositions[tc].z})
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        </aside>

        {/* Grid Area */}
        <div className="grid-container">
          <div className="grid-header">
            <span className="grid-label">
              Autoclave Floor — {AUTOCLAVE.length}" × {AUTOCLAVE.width}" (2D)
            </span>
          </div>
          
          <div className="axis-labels">
            <span>← Door</span>
            <span>X axis (length)</span>
            <span>Back →</span>
          </div>

          <div
            ref={gridRef}
            className={`grid ${drawingMode ? 'drawing-mode' : ''}`}
            style={{
              width: AUTOCLAVE.length * SCALE,
              height: AUTOCLAVE.width * SCALE,
            }}
            onMouseDown={handleGridMouseDown}
            onClick={handleGridClick}
            onMouseMove={handleGridMouseMove}
            onMouseUp={handleGridMouseUp}
            onMouseLeave={handleGridMouseUp}
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleGridClick}
          >
            {/* Grid lines */}
            <svg className="grid-svg" width="100%" height="100%">
              {/* Vertical lines every 50" */}
              {Array.from({ length: Math.floor(AUTOCLAVE.length / 50) + 1 }, (_, i) => (
                <g key={`v${i}`}>
                  <line
                    x1={i * 50 * SCALE}
                    y1={0}
                    x2={i * 50 * SCALE}
                    y2={AUTOCLAVE.width * SCALE}
                    stroke="rgba(255,255,255,0.1)"
                    strokeWidth="1"
                  />
                  <text
                    x={i * 50 * SCALE + 4}
                    y={12}
                    fill="rgba(255,255,255,0.3)"
                    fontSize="10"
                  >
                    {i * 50}"
                  </text>
                </g>
              ))}
              {/* Horizontal lines every 20" */}
              {Array.from({ length: Math.floor(AUTOCLAVE.width / 20) + 1 }, (_, i) => (
                <line
                  key={`h${i}`}
                  x1={0}
                  y1={i * 20 * SCALE}
                  x2={AUTOCLAVE.length * SCALE}
                  y2={i * 20 * SCALE}
                  stroke="rgba(255,255,255,0.1)"
                  strokeWidth="1"
                />
              ))}
              {/* Center line */}
              <line
                x1={0}
                y1={AUTOCLAVE.width * SCALE / 2}
                x2={AUTOCLAVE.length * SCALE}
                y2={AUTOCLAVE.width * SCALE / 2}
                stroke="rgba(255,255,255,0.25)"
                strokeWidth="2"
                strokeDasharray="8,4"
              />
            </svg>

            {/* Parts */}
            {parts.map((part, i) => {
              const partLeft = (part.center.x - part.bounds.nx) * SCALE;
              const partTop = (part.center.z - part.bounds.nz) * SCALE;
              const partWidth = (part.bounds.px + part.bounds.nx) * SCALE;
              const partHeight = (part.bounds.pz + part.bounds.nz) * SCALE;

              return (
                <div
                  key={i}
                  className="part"
                  style={{
                    left: partLeft,
                    top: partTop,
                    width: partWidth,
                    height: partHeight,
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    // Single click opens edit modal
                    setEditPartModal({
                      index: i,
                      name: part.name,
                      x: part.center.x,
                      z: part.center.z,
                      px: part.bounds.px,
                      nx: part.bounds.nx,
                      pz: part.bounds.pz,
                      nz: part.bounds.nz,
                      height: part.bounds.height || 10,
                    });
                  }}
                >
                  <span className="part-label">{part.name}</span>
                  <span className="part-size">{part.bounds.px + part.bounds.nx}" × {part.bounds.pz + part.bounds.nz}"</span>
                </div>
              );
            })}

            {/* Placed TCs */}
            {Object.entries(tcPositions).map(([tc, pos]) => {
              const colors = getTCColor(tc);
              return (
                <div
                  key={tc}
                  className="placed-tc"
                  style={{
                    left: pos.x * SCALE - 14,
                    top: pos.z * SCALE - 14,
                    backgroundColor: colors.bg,
                    borderColor: colors.border,
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditModal({ tc, x: pos.x, z: pos.z, y: pos.y || 0 });
                  }}
                >
                  <span style={{ color: colors.text }}>
                    {tc.replace('TC', '')}
                  </span>
                </div>
              );
            })}

            {/* Drop indicator for TC */}
            {draggedTC && (
              <div className="drop-hint">
                Drop {draggedTC} here
              </div>
            )}

            {/* Drawing mode indicator */}
            {drawingMode && !drawingPart && (
              <div className="drop-hint drawing">
                Click and drag to draw part
              </div>
            )}

            {/* Drawing preview rectangle */}
            {drawingPart && (
              <div 
                className="drawing-preview"
                style={{
                  left: Math.min(drawingPart.startX, drawingPart.endX) * SCALE,
                  top: Math.min(drawingPart.startZ, drawingPart.endZ) * SCALE,
                  width: Math.abs(drawingPart.endX - drawingPart.startX) * SCALE,
                  height: Math.abs(drawingPart.endZ - drawingPart.startZ) * SCALE,
                }}
              >
                <div className="drawing-size-label">
                  {Math.abs(drawingPart.endX - drawingPart.startX)}" × {Math.abs(drawingPart.endZ - drawingPart.startZ)}"
                </div>
              </div>
            )}
          </div>

          <div className="z-axis-label">Z axis (width)</div>

          {/* 3D View below 2D */}
          <div className="view-3d-header">
            <span className="grid-label">3D Model</span>
          </div>
          <div className="view-3d-container">
            <AutoclaveView3D
              tcPositions={tcPositions}
              parts={parts}
              tcData={currentCure?.tc_data}
              onTCClick={(tcName) => {
                const pos = tcPositions[tcName];
                if (pos) {
                  setEditModal({ tc: tcName, x: pos.x, z: pos.z, y: pos.y || 0 });
                }
              }}
              onPartClick={(index) => {
                const part = parts[index];
                if (part) {
                  setEditPartModal({
                    index,
                    name: part.name,
                    x: part.center.x,
                    z: part.center.z,
                    px: part.bounds.px,
                    nx: part.bounds.nx,
                    pz: part.bounds.pz,
                    nz: part.bounds.nz,
                    height: part.bounds.height || 10,
                  });
                }
              }}
            />
            <div className="view-3d-hint">
              Drag to rotate • Scroll to zoom • Click TC/Part to edit
            </div>
          </div>
        </div>

        {/* Parts Sidebar */}
        <aside className="sidebar sidebar-right">
          <h2 className="sidebar-title">Parts</h2>
          <p className="sidebar-hint">Click button, then draw on grid</p>
          
          {/* New Part button */}
          <div
            className={`new-part-card ${drawingMode ? 'active' : ''}`}
            onClick={() => setDrawingMode(!drawingMode)}
          >
            <span className="new-part-icon">+</span>
            <span className="new-part-text">New Part</span>
          </div>

          {/* Load Part from library */}
          <div
            className="new-part-card"
            onClick={() => setLoadPartModal(true)}
          >
            <span className="new-part-icon" style={{ fontSize: '14px' }}>&#8635;</span>
            <span className="new-part-text">Load Part</span>
          </div>
          
          <div className="parts-list">
            {parts.map((part, i) => (
              <div 
                key={i} 
                className="part-card"
                onClick={() => setEditPartModal({
                  index: i,
                  name: part.name,
                  x: part.center.x,
                  z: part.center.z,
                  px: part.bounds.px,
                  nx: part.bounds.nx,
                  pz: part.bounds.pz,
                  nz: part.bounds.nz,
                  height: part.bounds.height || 10,
                })}
              >
                <div className="part-card-header">
                  <span className="part-name">{part.name}</span>
                  <button 
                    className="btn-remove"
                    onClick={(e) => {
                      e.stopPropagation();
                      removePart(i);
                    }}
                  >×</button>
                </div>
                <div className="part-card-info">
                  Center: ({part.center.x}, {part.center.z})
                </div>
                <div className="part-card-info">
                  Size: {part.bounds.px + part.bounds.nx}" × {part.bounds.pz + part.bounds.nz}"
                </div>
              </div>
            ))}
            {parts.length === 0 && (
              <div className="no-parts">Drag "New Part" onto grid</div>
            )}
          </div>
        </aside>
      </div>

      {/* Legend */}
      <div className="legend">
        {Object.entries(STATUS_COLORS).map(([status, colors]) => (
          <div key={status} className="legend-item">
            <div className="legend-dot" style={{ backgroundColor: colors.bg }} />
            <span>{status.replace('_', ' ')}</span>
          </div>
        ))}
      </div>

      {/* Edit TC Modal */}
      {editModal && (
        <div className="modal-overlay" onClick={() => setEditModal(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3 className="modal-title">Position {editModal.tc}</h3>
            
            <div className="input-group">
              <label>X (length along autoclave)</label>
              <input
                type="number"
                value={editModal.x}
                onChange={(e) => setEditModal({...editModal, x: Number(e.target.value)})}
                min={0}
                max={AUTOCLAVE.length}
              />
              <span className="input-unit">inches</span>
            </div>
            
            <div className="input-group">
              <label>Z (width across autoclave)</label>
              <input
                type="number"
                value={editModal.z}
                onChange={(e) => setEditModal({...editModal, z: Number(e.target.value)})}
                min={0}
                max={AUTOCLAVE.width}
              />
              <span className="input-unit">inches</span>
            </div>
            
            <div className="input-group">
              <label>Y (height — optional)</label>
              <input
                type="number"
                value={editModal.y}
                onChange={(e) => setEditModal({...editModal, y: Number(e.target.value)})}
                min={0}
                max={AUTOCLAVE.height}
              />
              <span className="input-unit">inches</span>
            </div>

            <div className="modal-buttons">
              <button className="btn btn-danger" onClick={removePosition}>
                Remove
              </button>
              <button className="btn btn-primary" onClick={confirmPosition}>
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Save Template Modal */}
      {templateModal === 'save' && (
        <div className="modal-overlay" onClick={() => setTemplateModal(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3 className="modal-title">Save Layout Template</h3>
            <p className="template-hint">
              Saves current TC positions ({placedCount} placed) and {parts.length} part(s)
            </p>
            <div className="input-group">
              <label>Template Name</label>
              <input
                type="text"
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
                placeholder="e.g. Skin Panel Standard Load"
                autoFocus
                onKeyDown={(e) => e.key === 'Enter' && saveTemplate()}
              />
            </div>
            {templates.some(t => t.name === templateName.trim()) && (
              <p className="template-warning">A template with this name exists and will be overwritten</p>
            )}
            <div className="modal-buttons">
              <button className="btn btn-secondary" onClick={() => setTemplateModal(null)}>
                Cancel
              </button>
              <button className="btn btn-primary" onClick={saveTemplate} disabled={!templateName.trim()}>
                Save Template
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Load Template Modal */}
      {templateModal === 'load' && (
        <div className="modal-overlay" onClick={() => setTemplateModal(null)}>
          <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
            <h3 className="modal-title">Load Layout Template</h3>
            {templates.length === 0 ? (
              <p className="template-hint">No saved templates yet. Save a layout first.</p>
            ) : (
              <div className="template-list">
                {templates.map((t, i) => (
                  <div key={i} className="template-card">
                    <div className="template-card-header">
                      <span className="template-card-name">{t.name}</span>
                      <button className="btn-remove" onClick={() => deleteTemplate(i)}>×</button>
                    </div>
                    <div className="template-card-info">
                      {Object.keys(t.positions || {}).length} TCs, {(t.parts || []).length} parts
                    </div>
                    <div className="template-card-info">
                      Saved {new Date(t.date).toLocaleDateString()}
                    </div>
                    <button
                      className="btn btn-primary template-load-btn"
                      onClick={() => loadTemplate(t)}
                    >
                      Apply to Current Cure
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="modal-buttons">
              <button className="btn btn-secondary" onClick={() => setTemplateModal(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Part Modal */}
      {editPartModal && (
        <div className="modal-overlay" onClick={() => setEditPartModal(null)}>
          <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
            <h3 className="modal-title">Edit {editPartModal.name}</h3>
            
            <div className="input-group">
              <label>Part Name</label>
              <input
                type="text"
                value={editPartModal.name}
                onChange={(e) => setEditPartModal({...editPartModal, name: e.target.value})}
              />
            </div>

            <div className="input-row">
              <div className="input-group">
                <label>Center X</label>
                <input
                  type="number"
                  value={editPartModal.x}
                  onChange={(e) => setEditPartModal({...editPartModal, x: Number(e.target.value)})}
                />
              </div>
              <div className="input-group">
                <label>Center Z</label>
                <input
                  type="number"
                  value={editPartModal.z}
                  onChange={(e) => setEditPartModal({...editPartModal, z: Number(e.target.value)})}
                />
              </div>
            </div>

            <h4 className="modal-subtitle">Bounds (from center)</h4>
            
            <div className="input-row">
              <div className="input-group">
                <label>+X</label>
                <input
                  type="number"
                  value={editPartModal.px}
                  onChange={(e) => setEditPartModal({...editPartModal, px: Number(e.target.value)})}
                />
              </div>
              <div className="input-group">
                <label>-X</label>
                <input
                  type="number"
                  value={editPartModal.nx}
                  onChange={(e) => setEditPartModal({...editPartModal, nx: Number(e.target.value)})}
                />
              </div>
            </div>

            <div className="input-row">
              <div className="input-group">
                <label>+Z</label>
                <input
                  type="number"
                  value={editPartModal.pz}
                  onChange={(e) => setEditPartModal({...editPartModal, pz: Number(e.target.value)})}
                />
              </div>
              <div className="input-group">
                <label>-Z</label>
                <input
                  type="number"
                  value={editPartModal.nz}
                  onChange={(e) => setEditPartModal({...editPartModal, nz: Number(e.target.value)})}
                />
              </div>
            </div>

            <div className="input-group">
              <label>Height</label>
              <input
                type="number"
                value={editPartModal.height}
                onChange={(e) => setEditPartModal({...editPartModal, height: Number(e.target.value)})}
              />
            </div>

            <div className="modal-buttons">
              <button className="btn btn-danger" onClick={() => {
                removePart(editPartModal.index);
                setEditPartModal(null);
              }}>
                Delete
              </button>
              <button className="btn btn-secondary" onClick={() => {
                savePartToLibrary({
                  name: editPartModal.name,
                  bounds: {
                    px: editPartModal.px,
                    nx: editPartModal.nx,
                    pz: editPartModal.pz,
                    nz: editPartModal.nz,
                    height: editPartModal.height,
                  },
                });
              }}>
                Save to Library
              </button>
              <button className="btn btn-primary" onClick={confirmEditPart}>
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Load Part from Library Modal */}
      {loadPartModal && (
        <div className="modal-overlay" onClick={() => setLoadPartModal(false)}>
          <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
            <h3 className="modal-title">Load Part from Library</h3>
            {savedParts.length === 0 ? (
              <p className="template-hint">No saved parts yet. Edit a part and click "Save to Library" first.</p>
            ) : (
              <div className="template-list">
                {savedParts.map((sp, i) => (
                  <div key={i} className="template-card">
                    <div className="template-card-header">
                      <span className="template-card-name">{sp.name}</span>
                      <button className="btn-remove" onClick={() => deletePartFromLibrary(i)}>×</button>
                    </div>
                    <div className="template-card-info">
                      Size: {sp.bounds.px + sp.bounds.nx}" × {sp.bounds.pz + sp.bounds.nz}" × {sp.bounds.height}" tall
                    </div>
                    <div className="template-card-info">
                      Saved {new Date(sp.date).toLocaleDateString()}
                    </div>
                    <button
                      className="btn btn-primary template-load-btn"
                      onClick={() => loadPartFromLibrary(sp)}
                    >
                      Add to Layout
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="modal-buttons">
              <button className="btn btn-secondary" onClick={() => setLoadPartModal(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================
// SAMPLE DATA (fallback)
// ============================================
function getSampleData() {
  return [
    {
      "file": "AC42-1 2026-3-23",
      "date": "2026-03-23",
      "cure_start": "2026-03-23T14:00:59",
      "cure_end": "2026-03-23T17:05:57",
      "duration_mins": 185.0,
      "parts_loaded": true,
      "setpoint": 350.0,
      "tcs_total": 13,
      "tcs_excluded": [],
      "total_cold_events": 621,
      "total_hot_events": 668,
      "avg_spread": 25.2,
      "max_spread": 41.5,
      "tcs_reached_setpoint": 0,
      "tcs_missed_setpoint": 13,
      "tc_data": {
        "TC5": { "cold_spots": 0, "hot_spots": 0, "dwell_cold": 0, "dwell_hot": 0, "avg_dev": 0.98, "max_temp": 220.0, "status": "clean", "position": null },
        "TC6": { "cold_spots": 62, "hot_spots": 48, "dwell_cold": 5, "dwell_hot": 0, "avg_dev": -0.96, "max_temp": 215.6, "status": "critical", "position": null },
        "TC7": { "cold_spots": 56, "hot_spots": 110, "dwell_cold": 0, "dwell_hot": 14, "avg_dev": 3.39, "max_temp": 235.1, "status": "hot", "position": null },
        "TC8": { "cold_spots": 2, "hot_spots": 102, "dwell_cold": 0, "dwell_hot": 5, "avg_dev": 4.14, "max_temp": 224.0, "status": "hot", "position": null },
        "TC17": { "cold_spots": 0, "hot_spots": 37, "dwell_cold": 0, "dwell_hot": 5, "avg_dev": 1.75, "max_temp": 222.3, "status": "hot", "position": null },
        "TC18": { "cold_spots": 50, "hot_spots": 0, "dwell_cold": 3, "dwell_hot": 0, "avg_dev": -2.31, "max_temp": 215.9, "status": "critical", "position": null },
        "TC19": { "cold_spots": 61, "hot_spots": 44, "dwell_cold": 2, "dwell_hot": 0, "avg_dev": -1.67, "max_temp": 215.8, "status": "critical", "position": null },
        "TC33": { "cold_spots": 27, "hot_spots": 0, "dwell_cold": 0, "dwell_hot": 0, "avg_dev": -1.25, "max_temp": 217.1, "status": "cold_ramp", "position": null },
        "TC34": { "cold_spots": 92, "hot_spots": 49, "dwell_cold": 9, "dwell_hot": 0, "avg_dev": -2.45, "max_temp": 214.8, "status": "critical", "position": null },
        "TC40": { "cold_spots": 135, "hot_spots": 22, "dwell_cold": 14, "dwell_hot": 0, "avg_dev": -8.2, "max_temp": 205.4, "status": "critical", "position": null },
        "TC41": { "cold_spots": 48, "hot_spots": 80, "dwell_cold": 0, "dwell_hot": 6, "avg_dev": 2.47, "max_temp": 226.2, "status": "hot", "position": null },
        "TC42": { "cold_spots": 29, "hot_spots": 112, "dwell_cold": 0, "dwell_hot": 14, "avg_dev": 4.07, "max_temp": 225.9, "status": "hot", "position": null },
        "TC46": { "cold_spots": 59, "hot_spots": 64, "dwell_cold": 0, "dwell_hot": 0, "avg_dev": 0.05, "max_temp": 220.8, "status": "cold_ramp", "position": null },
      },
      "parts": []
    }
  ];
}

export default App;