// static/main.js

// ================= 摄像头 + ASR =================
(() => {
  const $camStatus = document.getElementById('camStatus');
  const $asrStatus = document.getElementById('asrStatus');
  const $partial   = document.getElementById('partial');
  const $finalList = document.getElementById('finalList');
  const $btnClear  = document.getElementById('btnClear');
  const $btnRe     = document.getElementById('btnReconnect');
  const $fps       = document.getElementById('fps');
  const canvas     = document.getElementById('canvas');
  const ctx        = canvas.getContext('2d');

  // === 获取/创建聊天容器（关键补丁） ===
  let chatContainer = document.getElementById('chatContainer');

  function ensureChatContainer() {
    // 已缓存且仍在文档中
    if (chatContainer && document.body.contains(chatContainer)) return chatContainer;

    // 重新获取，防热更新或 DOM 移动
    chatContainer = document.getElementById('chatContainer');
    if (!chatContainer) {
      chatContainer = document.createElement('div');
      chatContainer.id = 'chatContainer';

      // 优先挂到 finalList 的父容器；否则挂到 partial 的父容器；再否则挂到 body 兜底
      if ($finalList && $finalList.parentElement) {
        // 隐藏原来的 finalList
        $finalList.style.display = 'none';
        // 将聊天容器挂载到 finals div 内
        $finalList.parentElement.appendChild(chatContainer);
        console.log('[chat] 创建并挂载 #chatContainer 到 finalList 区域');
      } else if ($partial && $partial.parentElement) {
        $partial.parentElement.appendChild(chatContainer);
        console.log('[chat] 创建并挂载 #chatContainer 到 partial 区域');
      } else {
        document.body.appendChild(chatContainer);
        console.warn('[chat] 未找到合适锚点，已挂到 <body>');
      }
    }
    return chatContainer;
  }

  // 聊天消息管理
  let lastTimestamp = 0;
  const TIMESTAMP_INTERVAL = 5 * 60 * 1000; // 5分钟
  
  function shouldShowTimestamp() {
    const now = Date.now();
    if (now - lastTimestamp > TIMESTAMP_INTERVAL) {
      lastTimestamp = now;
      return true;
    }
    return false;
  }
  
  function formatTime(timestamp = Date.now()) {
    const date = new Date(timestamp);
    const hours = date.getHours().toString().padStart(2, '0');
    const minutes = date.getMinutes().toString().padStart(2, '0');
    return `${hours}:${minutes}`;
  }
  
  function addTimestamp() {
    const container = ensureChatContainer();
    const timestampDiv = document.createElement('div');
    timestampDiv.className = 'timestamp';
    timestampDiv.textContent = formatTime();
    container.appendChild(timestampDiv);
  }
  
  function addMessage(text, isUser = false, isSystem = false, isNav = false) {
    // 时间戳
    if (shouldShowTimestamp()) addTimestamp();

    const container = ensureChatContainer();

    // 行容器
    const messageDiv = document.createElement('div');
    const role = isSystem ? 'sys' : (isNav ? 'nav' : (isUser ? 'user' : 'ai'));
    messageDiv.className = `message ${role}`;

    // 气泡
    const bubbleDiv = document.createElement('div');
    bubbleDiv.className = 'bubble';
    bubbleDiv.textContent = text;

    if (isSystem || isUser) {
      messageDiv.appendChild(bubbleDiv);
    } else {
      const avatar = document.createElement('div');
      avatar.className = 'avatar';
      avatar.textContent = isNav ? '导' : 'AI';
      messageDiv.appendChild(avatar);
      messageDiv.appendChild(bubbleDiv);
    }

    container.appendChild(messageDiv);

    // 滚动到底部
    container.scrollTop = container.scrollHeight;
  }

  function setBadge(el, state, text){
    if (!el) return;
    const cls = state === true ? 'ok' : (state === false ? 'err' : (state || 'wait'));
    el.textContent = text;
    el.className = 'badge ' + cls;
  }

  function displayGuidance(raw) {
    const text = raw.slice('[导航]'.length).trim();
    if (!text) return;
    lastGuide.textContent = text;
    addMessage(text, false, false, true);
  }

  const stage = canvas.parentElement;
  const frameState = document.getElementById('frameState');
  const waitBadge = document.getElementById('waitBadge');
  const kpiLatency = document.getElementById('kpiLatency');
  const lastGuide = document.getElementById('lastGuide');
  const waveBars = document.getElementById('waveBars');
  let wsCam, wsUI, frames = 0, fpsTimer = 0, lastDrawPerf = 0, smoothDtMs = 0, staleTimer;

  function clearFrame(label, badgeState = 'wait', badgeText = '待推流') {
    clearTimeout(staleTimer);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    delete stage.dataset.frame;
    delete canvas.dataset.lastFrameAt;
    frameState.textContent = label;
    setBadge(waitBadge, badgeState, badgeText);
    $fps.textContent = '— FPS';
    if (kpiLatency) kpiLatency.textContent = '— ms';
    frames = 0;
    fpsTimer = 0;
    lastDrawPerf = 0;
    smoothDtMs = 0;
  }

  async function drawBlob(buf, socket) {
    const blob = buf instanceof Blob ? buf : new Blob([buf], {type: 'image/jpeg'});
    if (!blob.size) return;
    let bitmap, url;
    try {
      if (window.createImageBitmap) {
        bitmap = await createImageBitmap(blob);
      } else {
        bitmap = new Image();
        url = URL.createObjectURL(blob);
        bitmap.src = url;
        await bitmap.decode();
      }
      if (socket !== wsCam || socket.readyState !== WebSocket.OPEN) return;
      if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
      }
      ctx.drawImage(bitmap, 0, 0);
      canvas.dataset.lastFrameAt = String(Date.now());
      stage.dataset.frame = 'ready';
      setBadge(waitBadge, 'ok', '在线');
      clearTimeout(staleTimer);
      staleTimer = setTimeout(() => clearFrame('画面中断，等待恢复…', 'wait', '超时'), 4000);
      const now = performance.now();
      if (lastDrawPerf > 0) {
        const dt = now - lastDrawPerf;
        smoothDtMs = smoothDtMs > 0 ? (smoothDtMs * 0.75 + dt * 0.25) : dt;
      }
      lastDrawPerf = now;
      if (!fpsTimer) fpsTimer = now;
      frames++;
      if (now - fpsTimer >= 1000) {
        $fps.textContent = Math.round(frames * 1000 / (now - fpsTimer)) + ' FPS';
        if (kpiLatency && smoothDtMs > 0) {
          kpiLatency.textContent = Math.round(smoothDtMs) + ' ms';
        }
        fpsTimer = now;
        frames = 0;
      }
    } catch (error) {
      console.warn('视频帧解码失败', error);
    } finally {
      bitmap?.close?.();
      if (url) URL.revokeObjectURL(url);
    }
  }

  function connectCamera(){
    try{ if (wsCam) wsCam.close(); }catch(e){}
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    clearFrame('正在连接视频通道…', 'wait', '连接中');
    const socket = wsCam = new WebSocket(`${proto}://${location.host}/ws/viewer`);
    setBadge($camStatus, 'wait', '视频连接中');
    wsCam.binaryType = 'arraybuffer';
    wsCam.onopen  = ()=> {
      setBadge($camStatus, 'ok', '视频已连接');
      if (!stage.dataset.frame) {
        frameState.textContent = '等待眼镜画面…';
        setBadge(waitBadge, 'wait', '待推流');
      }
    };
    wsCam.onclose = () => {
      if (wsCam !== socket) return;
      clearFrame('视频通道已断开', 'err', '已断开');
      setBadge($camStatus, 'err', '视频已断开');
    };
    wsCam.onerror = ()=> {
      setBadge($camStatus, 'err', '视频异常');
      if (!stage.dataset.frame) {
        frameState.textContent = '视频通道连接异常';
        setBadge(waitBadge, 'err', '异常');
      }
    };
    wsCam.onmessage = (ev)=>{
      if (ev.data instanceof ArrayBuffer || ev.data instanceof Blob) drawBlob(ev.data, socket);
    };
  }

  function connectASR(){
    try{ if (wsUI) wsUI.close(); }catch(e){}
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const socket = wsUI = new WebSocket(`${proto}://${location.host}/ws_ui`);
    setBadge($asrStatus, 'wait', '语音连接中');
    waveBars?.classList.remove('is-live', 'is-speaking');
    wsUI.onopen  = ()=> {
      setBadge($asrStatus, 'ok', '语音已连接');
      waveBars?.classList.add('is-live');
    };
    wsUI.onclose = ()=> {
      if (socket !== wsUI) return;
      setBadge($asrStatus, 'err', '语音已断开');
      waveBars?.classList.remove('is-live', 'is-speaking');
    };
    wsUI.onerror = ()=> {
      setBadge($asrStatus, 'err', '语音异常');
      waveBars?.classList.remove('is-live', 'is-speaking');
    };
    wsUI.onmessage = (ev)=>{
      const s = ev.data || '';
      if (s.startsWith('INIT:')){
        try{
          const data = JSON.parse(s.slice(5));
          const initPartial = (data.partial || '').trim();
          $partial.textContent = initPartial || '等待音频…';
          waveBars?.classList.toggle('is-speaking', Boolean(initPartial));
          
          // 初始化时加载历史消息（识别 [AI] 与 [导航]）
          if (data.finals && data.finals.length > 0) {
            data.finals.forEach(text => {
              if (text.startsWith('[AI]')) {
                addMessage(text.substring(4).trim(), false);
              } else if (text.startsWith('[导航]')) {
                displayGuidance(text);
              } else if (text.startsWith('[系统]') || text.startsWith('[找物品]')) {
                addMessage(text, false, true);
              } else {
                addMessage(text, true);
              }
            });
          }
        }catch(e){}
        return;
      }
      if (s.startsWith('PARTIAL:')){ 
        const p = s.slice(8);
        $partial.textContent = p || '等待音频…';
        waveBars?.classList.toggle('is-speaking', Boolean(p.trim()));
        return; 
      }
      if (s.startsWith('FINAL:')){
        const text = s.slice(6);
        if (text.startsWith('[AI]')) {
          addMessage(text.substring(4).trim(), false);
        } else if (text.startsWith('[导航]')) {
          displayGuidance(text);
        } else if (text.startsWith('[系统]') || text.startsWith('[找物品]')) {
          addMessage(text, false, true);
        } else {
          addMessage(text, true);  // 其它仍按右侧
        }
        $partial.textContent = '等待音频…';
        waveBars?.classList.remove('is-speaking');
        return;
      }
    }
  }

  $btnClear.onclick = ()=> {
    lastGuide.textContent = '暂无提示'; 
    const container = ensureChatContainer();
    // 清空聊天记录
    const messages = container.querySelectorAll('.message, .timestamp');
    messages.forEach(msg => msg.remove());
    lastTimestamp = 0; // 重置时间戳计数
  };
  $btnRe.onclick    = ()=> { connectCamera(); connectASR(); };

  connectCamera();
  connectASR();
})();


// ================= IMU 3D（无虚线框、无滚动条、上下对齐、自适应） =================
(async () => {
  const [THREE, {GLTFLoader}] = await Promise.all([
    import('three'),
    import('static/vendor/three/examples/jsm/loaders/GLTFLoader.js')
  ]);
  const container = document.getElementById('imu_view'); // 左侧3D容器
  const hud       = document.getElementById('imu_hud');  // 右侧IMU容器

  if (container) container.style.background = 'transparent';
  if (hud) {
    Object.assign(hud.style, {
      position: 'relative',
      overflow: 'hidden',
      background: 'transparent'
    });
  }

  // 右侧：不再额外创建 dock 背板（直接用 hud 当整块背景）
  // 数据面板只负责显示文字，不再自带背景与边框

  // three.js 渲染器
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 1000);

  // 画质相关
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.setClearColor(0x000000, 0); // 透明背景

  // ——— 核心：左右窗口“上下齐+自适应等比” ———
  let syncRaf = 0;
  function syncHeights() {
    if (!container || !hud) return;
    const w = container.clientWidth || 600;
  
    // 可选：固定高宽比（例如 const MODEL_ASPECT = 16/9;）
    // 如果保持 null，就以右侧面板高度为准
    const MODEL_ASPECT = null;
  
    let targetH;
    if (MODEL_ASPECT && Number(MODEL_ASPECT) > 0) {
      targetH = Math.max(240, Math.round(w / Number(MODEL_ASPECT)));
    } else {
      const padding = 16; // 右侧内边距余量
      const contentH = (document.getElementById('data-panel')?.offsetHeight || 0) + padding;
      targetH = Math.max(280, contentH);
    }
  
    hud.style.height = `${targetH}px`;
    hud.style.maxHeight = 'none';
    hud.style.overflow = 'hidden';
  
    container.style.height = `${targetH}px`;
    renderer.setSize(w, targetH);
    camera.aspect = w / targetH;
    camera.updateProjectionMatrix();
  }
  
  function requestSync() {
    cancelAnimationFrame(syncRaf);
    syncRaf = requestAnimationFrame(syncHeights);
  }
  
  // 初次与窗口变化时，同步左右高度
  requestSync();
  window.addEventListener('resize', requestSync);
  
  // 数据变化时也同步（放在 updateDataPanel 内）
  function updateDataPanel(roll, pitch, yaw, gx, gy, gz, ax, ay, az) {
    document.getElementById('panel-roll').textContent  = roll.toFixed(1)  + '°';
    document.getElementById('panel-pitch').textContent = pitch.toFixed(1) + '°';
    document.getElementById('panel-yaw').textContent   = yaw.toFixed(1)   + '°';
    document.getElementById('panel-gx').textContent    = gx.toFixed(1);
    document.getElementById('panel-gy').textContent    = gy.toFixed(1);
    document.getElementById('panel-gz').textContent    = gz.toFixed(1);
    document.getElementById('panel-ax').textContent    = ax.toFixed(2);
    document.getElementById('panel-ay').textContent    = ay.toFixed(2);
    document.getElementById('panel-az').textContent    = az.toFixed(2);
  
    requestSync(); // 数据刷新后同步高度
  }


  container.appendChild(renderer.domElement);

  // ========== 场景 ==========
  const group = new THREE.Group();
  scene.add(group);

  const axesHelper = new THREE.AxesHelper(4);
  scene.add(axesHelper);

  function createAxisLabel(text, position, color) {
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d');
    c.width = 128; c.height = 64;
    ctx.fillStyle = color;
    ctx.font = 'Bold 24px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 64, 32);
    const tex = new THREE.CanvasTexture(c);
    const mat = new THREE.SpriteMaterial({ map: tex });
    const spr = new THREE.Sprite(mat);
    spr.position.copy(position);
    spr.scale.set(0.8, 0.4, 1);
    return spr;
  }
  scene.add(createAxisLabel('X', new THREE.Vector3(4.5, 0, 0), '#dc2626'));
  scene.add(createAxisLabel('Y', new THREE.Vector3(0, 4.5, 0), '#059669'));
  scene.add(createAxisLabel('Z', new THREE.Vector3(0, 0, 4.5), '#165dff'));

  function createScale() {
    const g = new THREE.Group();
    for (let i = 1; i <= 4; i++) {
      const geo = new THREE.SphereGeometry(0.05, 8, 6);
      const mk = (c)=> new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: c }));
      const mx = mk(0xef4444); mx.position.set(i, 0, 0); g.add(mx);
      const my = mk(0x10b981); my.position.set(0, i, 0); g.add(my);
      const mz = mk(0x2563eb); mz.position.set(0, 0, i); g.add(mz);
    }
    return g;
  }
  scene.add(createScale());

  function createDirectionLabels() {
    [
      { t: '前', p: new THREE.Vector3(0, 0, 5),  c: '#0284c7' },
      { t: '后', p: new THREE.Vector3(0, 0,-5),  c: '#0284c7' },
      { t: '左', p: new THREE.Vector3(-5,0, 0),  c: '#b45309' },
      { t: '右', p: new THREE.Vector3( 5,0, 0),  c: '#b45309' },
      { t: '上', p: new THREE.Vector3(0, 5, 0),  c: '#6d28d9' },
      { t: '下', p: new THREE.Vector3(0,-5, 0),  c: '#6d28d9' },
    ].forEach(d => scene.add(createAxisLabel(d.t, d.p, d.c)));
  }
  createDirectionLabels();

  camera.position.set(4,4,6);
  camera.lookAt(0,0,0);

  // ========== 右侧 IMU 数据展示 ==========
  function createDataPanel() {
    const panel = document.createElement('div');
    panel.id = 'data-panel';
    panel.style.cssText = `
      width: 100%;
      color: #0f172a;
      font-family: 'JetBrains Mono','Cascadia Mono','Consolas',monospace;
      font-size: 12px;
      font-variant-numeric: tabular-nums;
      overflow: hidden;
    `;
    panel.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;padding-bottom:10px;border-bottom:1px solid #dde5f0;">
        <span style="font-weight:700;color:#165dff;font-size:13px;letter-spacing:0.05em;">6-DOF 姿态遥测</span>
        <span style="font-size:11px;color:#64748b;">次要遥测参数</span>
      </div>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:10px;">
        <div style="background:#ffffff;border:1px solid #dde5f0;border-radius:10px;padding:10px 12px;box-shadow:0 2px 6px rgba(15,23,42,0.03);">
          <div style="color:#64748b;font-size:10px;margin-bottom:3px;">翻滚角 Roll</div>
          <div id="panel-roll" style="color:#e11d48;font-size:17px;font-weight:700;">0.0°</div>
        </div>
        <div style="background:#ffffff;border:1px solid #dde5f0;border-radius:10px;padding:10px 12px;box-shadow:0 2px 6px rgba(15,23,42,0.03);">
          <div style="color:#64748b;font-size:10px;margin-bottom:3px;">俯仰角 Pitch</div>
          <div id="panel-pitch" style="color:#059669;font-size:17px;font-weight:700;">0.0°</div>
        </div>
        <div style="background:#ffffff;border:1px solid #dde5f0;border-radius:10px;padding:10px 12px;box-shadow:0 2px 6px rgba(15,23,42,0.03);">
          <div style="color:#64748b;font-size:10px;margin-bottom:3px;">偏航角 Yaw</div>
          <div id="panel-yaw" style="color:#165dff;font-size:17px;font-weight:700;">0.0°</div>
        </div>
      </div>
      <div style="background:#ffffff;border:1px solid #dde5f0;border-radius:10px;padding:9px 12px;margin-bottom:10px;">
        <div style="color:#64748b;font-size:11px;margin-bottom:6px;">角速度 Gyro (°/s)</div>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;">
          <div><span style="color:#94a3b8;font-size:10px;">X </span><span id="panel-gx" style="color:#334155;font-size:12px;font-weight:600;">0.0</span></div>
          <div><span style="color:#94a3b8;font-size:10px;">Y </span><span id="panel-gy" style="color:#334155;font-size:12px;font-weight:600;">0.0</span></div>
          <div><span style="color:#94a3b8;font-size:10px;">Z </span><span id="panel-gz" style="color:#334155;font-size:12px;font-weight:600;">0.0</span></div>
        </div>
      </div>
      <div style="background:#ffffff;border:1px solid #dde5f0;border-radius:10px;padding:9px 12px;">
        <div style="color:#64748b;font-size:11px;margin-bottom:6px;">线加速度 Accel (m/s²)</div>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;">
          <div><span style="color:#94a3b8;font-size:10px;">X </span><span id="panel-ax" style="color:#334155;font-size:12px;font-weight:600;">0.00</span></div>
          <div><span style="color:#94a3b8;font-size:10px;">Y </span><span id="panel-ay" style="color:#334155;font-size:12px;font-weight:600;">0.00</span></div>
          <div><span style="color:#94a3b8;font-size:10px;">Z </span><span id="panel-az" style="color:#334155;font-size:12px;font-weight:600;">0.00</span></div>
        </div>
      </div>
    `;
    hud.appendChild(panel);
    return panel;
  }
  const dataPanel = createDataPanel();

  function updateDataPanel(roll, pitch, yaw, gx, gy, gz, ax, ay, az) {
    document.getElementById('panel-roll').textContent  = roll.toFixed(1)  + '°';
    document.getElementById('panel-pitch').textContent = pitch.toFixed(1) + '°';
    document.getElementById('panel-yaw').textContent   = yaw.toFixed(1)   + '°';
    document.getElementById('panel-gx').textContent    = gx.toFixed(1);
    document.getElementById('panel-gy').textContent    = gy.toFixed(1);
    document.getElementById('panel-gz').textContent    = gz.toFixed(1);
    document.getElementById('panel-ax').textContent    = ax.toFixed(2);
    document.getElementById('panel-ay').textContent    = ay.toFixed(2);
    document.getElementById('panel-az').textContent    = az.toFixed(2);
  }

  // ========== 棚拍级柔和灯光（适配极简科研浅色风） ==========
  const hemiLight = new THREE.HemisphereLight(0xf8fbff, 0xcbd5e1, 1.15);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xffffff, 1.45);
  keyLight.position.set(5, 8, 6);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.width = 2048;
  keyLight.shadow.mapSize.height = 2048;
  keyLight.shadow.camera.near = 0.5;
  keyLight.shadow.camera.far  = 50;
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0xdbeafe, 0.75);
  fillLight.position.set(-5, 3, 2);
  scene.add(fillLight);

  const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.55);
  rimLight.position.set(0, 4, -6);
  scene.add(rimLight);

  // ========== 模型 ==========
  let glassModel = null;
  const loader = new GLTFLoader();
  loader.load(
    'static/models/aiglass.glb',
    (gltf) => {
      glassModel = gltf.scene;
      glassModel.scale.set(2, 2, 2);
      glassModel.position.set(0, 0, 0);
      glassModel.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
          if (child.material) {
            if (child.material.transparent || child.material.opacity < 1) {
              child.material.envMapIntensity = 1.5;
              child.material.roughness = 0.1;
              child.material.metalness = 0.8;
            }
          }
        }
      });
      group.add(glassModel);
    },
    undefined,
    (error) => {
      console.error('GLB加载失败:', error);
      const fallbackCube = new THREE.Mesh(
        new THREE.BoxGeometry(2,2,2),
        new THREE.MeshStandardMaterial({ color: 0x00aaff, metalness: 0.7, roughness: 0.3, envMapIntensity: 1.0 })
      );
      fallbackCube.castShadow = true;
      fallbackCube.receiveShadow = true;
      group.add(fallbackCube);
    }
  );

  // 渲染循环
  (function animate(){
    requestAnimationFrame(animate);
    renderer.render(scene, camera);
  })();

  // ===== IMU 数学与数据通道（原逻辑保持） =====
  // 安装补偿
  const MOUNT_RX = 0, MOUNT_RY = -90, MOUNT_RZ = 0;
  const qMount = new THREE.Quaternion()
    .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0), THREE.MathUtils.degToRad(MOUNT_RY)))
    .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1), THREE.MathUtils.degToRad(MOUNT_RZ)))
    .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1,0,0), THREE.MathUtils.degToRad(MOUNT_RX)));

  const FOLLOW = 0.85;
  const $ = id=>document.getElementById(id);
  const updateSlider=(idBase,v)=>{ const sl=$(`${idBase}_sl`), tv=$(`${idBase}_val`); if(sl){ const min=+sl.min,max=+sl.max; sl.value=Math.max(min,Math.min(max,v)); } if(tv) tv.textContent=(typeof v==='number'?v.toFixed(2):'-'); };

  let MED_N = Number($('medn').value);
  $('medn').onchange = e => MED_N = Number(e.target.value);

  let STILL_W = Number($('still_w').value);
  $('still_w').onchange = e => STILL_W = Number(e.target.value);

  let ANG_EMA = Number($('ang_ema').value);
  $('ang_ema').onchange = e => ANG_EMA = Number(e.target.value);

  let GRAV_BETA = Number($('grav_beta').value);
  $('grav_beta').onchange = e => GRAV_BETA = Number(e.target.value);

  let YAW_DB = Number($('yaw_db').value);
  $('yaw_db').onchange = e => YAW_DB = Number(e.target.value);

  let YAW_LEAK = Number($('yaw_leak').value);
  $('yaw_leak').onchange = e => YAW_LEAK = Number(e.target.value);

  let autoRezero = true;
  $('auto_rezero').onchange = e=>{ autoRezero = e.target.checked; };

  let autoBias = true;
  $('auto_bias').onchange = e=>{ autoBias = e.target.checked; };

  let useProj = true;
  $('use_proj').onchange = e=>{ useProj = e.target.checked; };

  let freezeStill = true;
  $('freeze_still').onchange = e=>{ freezeStill = e.target.checked; };

  const mkMed = () => ({buf:[], push(v){ this.buf.push(v); if(this.buf.length>MED_N) this.buf.shift(); const arr=[...this.buf].sort((a,b)=>a-b); const m=arr[Math.floor(arr.length/2)]; return {median:m,valid:this.buf.length===MED_N}; }});
  const fx = mkMed(), fy = mkMed(), fz = mkMed();
  const gx = mkMed(), gy = mkMed(), gz = mkMed();

  const rad2deg = r=> r*180/Math.PI;
  const wrap180 = a => { a%=360; if(a>=180)a-=360; if(a<-180)a+=360; return a; };

  let lastTS=0;
  let yaw=0;
  let ref = { roll:0, pitch:0, yaw:0 };
  let holdStart=0, isStill=false;

  let gLP = {x:0,y:0,z:0};
  const G = 9.807, A_TOL = 0.08*G;

  let gOff = {x:0,y:0,z:0};
  const BIAS_ALPHA = 0.002;

  let Rf=0, Pf=0, Yf=0;

  document.getElementById('btn_zero').onclick  = ()=>{ ref = { roll: Rf, pitch: Pf, yaw: Yf }; };
  document.getElementById('btn_reset').onclick = ()=>{ ref = {roll:0,pitch:0,yaw:0}; yaw=0; Rf=0; Pf=0; Yf=0; };
  document.getElementById('btn_bias_now').onclick = ()=>{ gOff = {...lastGy}; };

  let lastGy = {x:0,y:0,z:0};

  const imu_ws_state = document.getElementById('imu_ws_state');
  function setImuBadge(state, text){
    const cls = state === true ? 'ok' : (state === false ? 'err' : (state || 'wait'));
    imu_ws_state.textContent = text;
    imu_ws_state.className = 'badge ' + cls;
  }

  const ws = new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/ws');
  setImuBadge('wait', '姿态连接中');
  ws.onopen  = ()=> setImuBadge('ok', '姿态已连接');
  ws.onclose = ()=> setImuBadge('err', '姿态已断开');
  ws.onerror = ()=> setImuBadge('err', '姿态异常');
  ws.onmessage = (ev)=>{
    try{
      const d = JSON.parse(ev.data);
      const t = (typeof d.ts==='number') ? d.ts : performance.now();
      let dt = (!lastTS || (t-lastTS)<=0 || (t-lastTS)>300) ? 0.02 : (t-lastTS)/1000;
      lastTS = t;

      let ax = Number(d?.accel?.x)||0, ay=Number(d?.accel?.y)||0, az=Number(d?.accel?.z)||0;
      let wx = Number(d?.gyro ?.x)||0, wy=Number(d?.gyro ?.y)||0, wz=Number(d?.gyro ?.z)||0;

      const fxr = fx.push(ax), fyr=fy.push(ay), fzr=fz.push(az);
      const gxr = gx.push(wx), gyr=gy.push(wy), gzr=gz.push(wz);
      if (fxr.valid) { ax = fxr.median; ay=fyr.median; az=fzr.median; }
      if (gxr.valid) { wx = gxr.median; wy=gyr.median; wz=gzr.median; }

      lastGy = {x:wx,y:wy,z:wz};

      gLP.x = GRAV_BETA*gLP.x + (1-GRAV_BETA)*ax;
      gLP.y = GRAV_BETA*gLP.y + (1-GRAV_BETA)*ay;
      gLP.z = GRAV_BETA*gLP.z + (1-GRAV_BETA)*az;
      const gmag = Math.hypot(gLP.x, gLP.y, gLP.z) || 1;
      const gHat = { x: gLP.x/gmag, y: gLP.y/gmag, z: gLP.z/gmag };

      const roll  = rad2deg(Math.atan2(az, ay));
      const pitch = rad2deg(Math.atan2(-ax, ay));

      const aNorm = Math.hypot(ax,ay,az);
      const wNorm = Math.hypot(wx,wy,wz);
      const nearFlat = Math.abs(roll) < 2.0 && Math.abs(pitch) < 2.0;
      const stillCond = (Math.abs(aNorm-G) < A_TOL) && (wNorm < STILL_W);

      if (stillCond) {
        if (!holdStart) holdStart = t;
        if (!isStill && (t - holdStart) > 350) isStill = true;
        if (autoBias) {
          gOff.x = (1-BIAS_ALPHA)*gOff.x + BIAS_ALPHA*wx;
          gOff.y = (1-BIAS_ALPHA)*gOff.y + BIAS_ALPHA*wy;
          gOff.z = (1-BIAS_ALPHA)*gOff.z + BIAS_ALPHA*wz;
        }
      } else { holdStart = 0; isStill = false; }

      let yawdot = useProj
        ? ( (wx - gOff.x)*gHat.x + (wy - gOff.y)*gHat.y + (wz - gOff.z)*gHat.z )
        : ( wy - gOff.y );

      if (Math.abs(yawdot) < YAW_DB) yawdot = 0;
      if (freezeStill && stillCond) yawdot = 0;

      yaw = wrap180(yaw + yawdot*dt);

      if (YAW_LEAK>0 && nearFlat && stillCond && Math.abs(yaw) > 0) {
        const step = YAW_LEAK * dt * Math.sign(-yaw);
        if (Math.abs(yaw) <= Math.abs(step)) yaw = 0; else yaw += step;
      }

      const alpha = ANG_EMA;
      Rf = alpha*roll  + (1-alpha)*Rf;
      Pf = alpha*pitch + (1-alpha)*Pf;
      Yf = alpha*yaw   + (1-alpha)*Yf;

      if (autoRezero && nearFlat && wNorm < STILL_W) {
        if (!holdStart) holdStart = t;
        if (!isStill && (t - holdStart) > 350) {
          ref = { roll: Rf, pitch: Pf, yaw: Yf };
          isStill = true;
        }
      }

      const R = wrap180(Rf - ref.roll);
      const P = wrap180(Pf - ref.pitch);
      const Y = wrap180(Yf - ref.yaw);

      const qBody = new THREE.Quaternion()
        .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0), THREE.MathUtils.degToRad(Y)))
        .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1), THREE.MathUtils.degToRad(P)))
        .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1,0,0), THREE.MathUtils.degToRad(R)));
      const q = qMount.clone().multiply(qBody);

      if (FOLLOW >= 0.999) group.setRotationFromQuaternion(q);
      else group.quaternion.slerp(q, FOLLOW);

      updateSlider('roll',  R);
      updateSlider('pitch', P);
      updateSlider('yaw',   Y);

      updateSlider('gx', wx); updateSlider('gy', wy); updateSlider('gz', wz);
      updateSlider('ax', ax); updateSlider('ay', ay); updateSlider('az', az);
      
      // 更新右侧数据
      updateDataPanel(R, P, Y, wx, wy, wz, ax, ay, az);
    } catch(e){}
  };

  // 初次与窗口改变时，保持左右上下对齐
  window.addEventListener('resize', requestSync);
  requestSync();
})().catch(error => {
  const status = document.getElementById('imu_ws_state');
  status.className = 'badge err';
  status.textContent = '姿态模块未加载，请检查网络或浏览器图形支持';
  console.warn('姿态模块加载失败', error);
});
