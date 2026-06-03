const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const mqtt = require('mqtt');
const WebSocket = require('ws');

const app = express();
const PORT = 5000;

// Middleware
app.use(cors());
app.use(express.json({ limit: '50mb' }));

// Path to cure_history.json
// Change this to match where your Python script saves the file
const DATA_FILE = path.join(__dirname, 'data', 'cure_history.json');

// Ensure data directory exists
const dataDir = path.dirname(DATA_FILE);
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

// Initialize empty JSON if file doesn't exist
if (!fs.existsSync(DATA_FILE)) {
  fs.writeFileSync(DATA_FILE, '[]', 'utf8');
  console.log('Created empty cure_history.json');
}

// ============================================
// API ROUTES
// ============================================

// GET /api/cures - Get all cure records
app.get('/api/cures', (req, res) => {
  try {
    const data = fs.readFileSync(DATA_FILE, 'utf8');
    const cures = JSON.parse(data);
    console.log(`GET /api/cures - Returning ${cures.length} records`);
    res.json(cures);
  } catch (error) {
    console.error('Error reading cure data:', error);
    res.status(500).json({ error: 'Failed to read cure data' });
  }
});

// GET /api/cures-summary - Lightweight list for dropdown/selection
app.get('/api/cures-summary', (req, res) => {
  try {
    const data = fs.readFileSync(DATA_FILE, 'utf8');
    const cures = JSON.parse(data);
    const summary = cures.map(c => ({
      file: c.file,
      date: c.date,
      tcs_total: c.tcs_total,
    }));
    console.log(`GET /api/cures-summary - Returning ${summary.length} summaries`);
    res.json(summary);
  } catch (error) {
    console.error('Error reading cure data:', error);
    res.status(500).json({ error: 'Failed to read cure data' });
  }
});

// GET /api/cures/:file - Get single cure by filename
app.get('/api/cures/:file', (req, res) => {
  try {
    const data = fs.readFileSync(DATA_FILE, 'utf8');
    const cures = JSON.parse(data);
    const cure = cures.find(c => c.file === req.params.file);
    
    if (!cure) {
      return res.status(404).json({ error: 'Cure not found' });
    }
    
    console.log(`GET /api/cures/${req.params.file} - Found`);
    res.json(cure);
  } catch (error) {
    console.error('Error reading cure data:', error);
    res.status(500).json({ error: 'Failed to read cure data' });
  }
});

// PUT /api/cures/:file - Update single cure (TC positions, parts)
app.put('/api/cures/:file', (req, res) => {
  try {
    const data = fs.readFileSync(DATA_FILE, 'utf8');
    const cures = JSON.parse(data);
    const index = cures.findIndex(c => c.file === req.params.file);
    
    if (index === -1) {
      return res.status(404).json({ error: 'Cure not found' });
    }
    
    // Update the cure record
    cures[index] = { ...cures[index], ...req.body };
    
    // Save back to file
    fs.writeFileSync(DATA_FILE, JSON.stringify(cures, null, 2), 'utf8');
    
    console.log(`PUT /api/cures/${req.params.file} - Updated`);
    res.json(cures[index]);
  } catch (error) {
    console.error('Error updating cure data:', error);
    res.status(500).json({ error: 'Failed to update cure data' });
  }
});

// POST /api/cures - Add new cure record
app.post('/api/cures', (req, res) => {
  try {
    const data = fs.readFileSync(DATA_FILE, 'utf8');
    const cures = JSON.parse(data);
    
    // Check if cure already exists
    const existingIndex = cures.findIndex(c => c.file === req.body.file);
    
    if (existingIndex !== -1) {
      // Update existing
      cures[existingIndex] = req.body;
      console.log(`POST /api/cures - Updated existing: ${req.body.file}`);
    } else {
      // Add new
      cures.push(req.body);
      console.log(`POST /api/cures - Added new: ${req.body.file}`);
    }
    
    fs.writeFileSync(DATA_FILE, JSON.stringify(cures, null, 2), 'utf8');
    res.json(req.body);
  } catch (error) {
    console.error('Error adding cure data:', error);
    res.status(500).json({ error: 'Failed to add cure data' });
  }
});

// PUT /api/cures - Save all cures (bulk update)
app.put('/api/cures', (req, res) => {
  try {
    const cures = req.body;
    
    if (!Array.isArray(cures)) {
      return res.status(400).json({ error: 'Expected array of cures' });
    }
    
    fs.writeFileSync(DATA_FILE, JSON.stringify(cures, null, 2), 'utf8');
    
    console.log(`PUT /api/cures - Saved ${cures.length} records`);
    res.json({ success: true, count: cures.length });
  } catch (error) {
    console.error('Error saving cure data:', error);
    res.status(500).json({ error: 'Failed to save cure data' });
  }
});

// DELETE /api/cures/:file - Delete a cure record
app.delete('/api/cures/:file', (req, res) => {
  try {
    const data = fs.readFileSync(DATA_FILE, 'utf8');
    const cures = JSON.parse(data);
    const filtered = cures.filter(c => c.file !== req.params.file);
    
    if (filtered.length === cures.length) {
      return res.status(404).json({ error: 'Cure not found' });
    }
    
    fs.writeFileSync(DATA_FILE, JSON.stringify(filtered, null, 2), 'utf8');
    
    console.log(`DELETE /api/cures/${req.params.file} - Deleted`);
    res.json({ success: true });
  } catch (error) {
    console.error('Error deleting cure data:', error);
    res.status(500).json({ error: 'Failed to delete cure data' });
  }
});

// GET /api/stats - Get aggregate statistics for LLM training
app.get('/api/stats', (req, res) => {
  try {
    const data = fs.readFileSync(DATA_FILE, 'utf8');
    const cures = JSON.parse(data);
    
    // Calculate aggregate stats
    const stats = {
      total_cures: cures.length,
      cures_with_positions: cures.filter(c => 
        Object.values(c.tc_data || {}).some(tc => tc.position !== null)
      ).length,
      cures_with_parts: cures.filter(c => (c.parts || []).length > 0).length,
      total_cold_events: cures.reduce((sum, c) => sum + (c.total_cold_events || 0), 0),
      total_hot_events: cures.reduce((sum, c) => sum + (c.total_hot_events || 0), 0),
      avg_spread: cures.length > 0 
        ? (cures.reduce((sum, c) => sum + (c.avg_spread || 0), 0) / cures.length).toFixed(1)
        : 0,
    };
    
    console.log('GET /api/stats');
    res.json(stats);
  } catch (error) {
    console.error('Error calculating stats:', error);
    res.status(500).json({ error: 'Failed to calculate stats' });
  }
});

// ============================================
// START SERVER
// ============================================

// ============================================
// MQTT - Subscribe to autoclave data
// ============================================
const MQTT_BROKER = process.env.MQTT_BROKER || 'mqtt://localhost:1883';
const mqttClient = mqtt.connect(MQTT_BROKER);

// Live state of all autoclaves
const liveData = {};

mqttClient.on('connect', () => {
  console.log(`Connected to MQTT broker at ${MQTT_BROKER}`);
  mqttClient.subscribe('autoclave/+/tc/+/temperature');
  mqttClient.subscribe('autoclave/+/pressure');
  mqttClient.subscribe('autoclave/+/vacuum');
  mqttClient.subscribe('autoclave/+/status');
});

mqttClient.on('error', (err) => {
  console.error('MQTT connection error:', err.message);
  console.log('Server will continue without live data. Start Mosquitto to enable MQTT.');
});

mqttClient.on('message', (topic, payload) => {
  const parts = topic.split('/');
  // topic format: autoclave/{id}/tc/{num}/temperature
  //            or autoclave/{id}/pressure
  const autoclaveId = parts[1];

  if (!liveData[autoclaveId]) {
    liveData[autoclaveId] = { tcs: {}, pressure: 0, vacuum: 0, status: 'unknown' };
  }

  if (parts[2] === 'tc') {
    const tcNum = parts[3];
    liveData[autoclaveId].tcs[tcNum] = {
      temperature: parseFloat(payload.toString()),
      timestamp: Date.now(),
    };
  } else {
    // pressure, vacuum, status
    const key = parts[2];
    const value = key === 'status' ? payload.toString() : parseFloat(payload.toString());
    liveData[autoclaveId][key] = value;
  }

  // Push to all connected WebSocket clients
  const msg = JSON.stringify({
    topic,
    value: payload.toString(),
    timestamp: Date.now(),
  });
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(msg);
    }
  });
});

// ============================================
// REST endpoint for current live snapshot
// ============================================
app.get('/api/live', (req, res) => {
  res.json(liveData);
});

// ============================================
// START SERVERS
// ============================================
const server = app.listen(PORT, () => {
  console.log(`
╔═══════════════════════════════════════════════════╗
║   TC Placement API Server                         ║
║   Running on http://localhost:${PORT}             ║
╠═══════════════════════════════════════════════════╣
║   Endpoints:                                      ║
║   GET    /api/cures         - All cures           ║
║   GET    /api/cures-summary - Lightweight list    ║
║   GET    /api/cures/:file   - Single cure         ║
║   PUT    /api/cures/:file   - Update cure         ║
║   POST   /api/cures         - Add cure            ║
║   PUT    /api/cures         - Bulk save           ║
║   DELETE /api/cures/:file   - Delete cure         ║
║   GET    /api/stats         - Aggregate stats     ║
║   GET    /api/live          - Live autoclave data  ║
╠═══════════════════════════════════════════════════╣
║   MQTT:  ${MQTT_BROKER}
║   WS:    ws://localhost:5001
║   Data:  ${DATA_FILE}
╚═══════════════════════════════════════════════════╝
  `);
});

// WebSocket server on separate port for live push
const wss = new WebSocket.Server({ port: 5001 });

wss.on('connection', (ws) => {
  console.log('React client connected via WebSocket');
  // Send current snapshot immediately
  ws.send(JSON.stringify({ type: 'snapshot', data: liveData }));
});