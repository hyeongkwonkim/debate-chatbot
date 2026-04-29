document.addEventListener('DOMContentLoaded', () => {
  const loginPanel = document.getElementById('login-panel');
  const dashboardPanel = document.getElementById('dashboard-panel');
  const loginBtn = document.getElementById('login-btn');
  const pwInput = document.getElementById('admin-pw');
  
  const configTopic = document.getElementById('config-topic');
  const configTime = document.getElementById('config-time');
  const configTimerMode = document.getElementById('config-timer-mode');
  const saveConfigBtn = document.getElementById('save-config-btn');
  
  const studentList = document.getElementById('student-list');
  const monitorTitle = document.getElementById('monitor-title');
  const monitorChat = document.getElementById('monitor-chat');
  const alertBanner = document.getElementById('alert-banner');
  const globalTimer = document.getElementById('global-timer');

  let socket = null;
  let activeStudentsData = {};
  let currentlyMonitoring = null;

  loginBtn.addEventListener('click', () => {
    const pw = pwInput.value;
    if(!pw) return;

    socket = io();

    socket.emit('admin-join', pw);

    socket.on('admin-init', ({ activeStudents, config }) => {
      loginPanel.style.display = 'none';
      dashboardPanel.style.display = 'block';

      activeStudentsData = activeStudents;
      
      configTopic.value = config.topic;
      configTime.value = config.timeLimitSeconds;
      configTimerMode.value = config.timerMode;
      
      renderStudentList();
    });

    socket.on('admin-error', (err) => {
      alert(err);
      socket.disconnect();
    });

    socket.on('student-joined', (student) => {
      activeStudentsData[student.socketId] = { ...student, messages: [] };
      renderStudentList();
    });

    socket.on('student-left', (socketId) => {
      delete activeStudentsData[socketId];
      if(currentlyMonitoring === socketId) {
        monitorTitle.textContent = '학생 채팅 모니터링 (선택 시 표시)';
        monitorChat.innerHTML = '<p style="text-align: center; color: var(--text-muted); padding-top: 2rem;">학생이 퇴장했습니다.</p>';
        currentlyMonitoring = null;
      }
      renderStudentList();
    });

    socket.on('student-chat-update', ({ socketId, message }) => {
      if(activeStudentsData[socketId]) {
        activeStudentsData[socketId].messages.push(message);
        if(currentlyMonitoring === socketId) {
          appendMonitorMessage(message.sender, message.content);
        }
      }
    });

    socket.on('red-alert', ({ name, message }) => {
      alertBanner.textContent = `🚨 [욕설 감지] ${name} 학생: "${message}"`;
      alertBanner.style.display = 'block';
      setTimeout(() => {
        alertBanner.style.display = 'none';
      }, 10000);
    });

    socket.on('admin-config', ({ config, globalRemainingTime }) => {
      configTopic.value = config.topic;
      configTime.value = config.timeLimitSeconds;
      configTimerMode.value = config.timerMode;
      
      if(config.timerMode === 'global') {
        globalTimer.style.display = 'block';
        updateGlobalTimerUI(globalRemainingTime);
      } else {
        globalTimer.style.display = 'none';
      }
    });

    socket.on('timer-tick', ({ remainingTime, mode }) => {
      if(mode === 'global') {
        updateGlobalTimerUI(remainingTime);
      }
    });
  });

  saveConfigBtn.addEventListener('click', () => {
    if(!socket) return;
    const newConfig = {
      topic: configTopic.value,
      timeLimitSeconds: parseInt(configTime.value, 10),
      timerMode: configTimerMode.value
    };
    socket.emit('admin-update-config', newConfig);
    alert('설정이 변경되었습니다.');
  });

  function renderStudentList() {
    studentList.innerHTML = '';
    const ids = Object.keys(activeStudentsData);
    if(ids.length === 0) {
      studentList.innerHTML = '<p style="color: var(--text-muted);">현재 접속 중인 학생이 없습니다.</p>';
      return;
    }

    ids.forEach(id => {
      const s = activeStudentsData[id];
      const div = document.createElement('div');
      div.className = 'student-item';
      div.innerHTML = `<strong>${s.name}</strong> <span>${s.role}</span>`;
      div.onclick = () => startMonitoring(id);
      studentList.appendChild(div);
    });
  }

  function startMonitoring(socketId) {
    currentlyMonitoring = socketId;
    const s = activeStudentsData[socketId];
    monitorTitle.textContent = `${s.name} (${s.role}) - 채팅 모니터링`;
    monitorChat.innerHTML = '';
    
    if(s.messages) {
      s.messages.forEach(m => appendMonitorMessage(m.sender, m.content));
    }
  }

  function appendMonitorMessage(sender, content) {
    const div = document.createElement('div');
    div.className = `msg ${sender}`;
    div.textContent = content;
    monitorChat.appendChild(div);
    monitorChat.scrollTop = monitorChat.scrollHeight;
  }

  function updateGlobalTimerUI(time) {
    const m = Math.floor(time / 60).toString().padStart(2, '0');
    const s = (time % 60).toString().padStart(2, '0');
    globalTimer.textContent = `Global: ${m}:${s}`;
  }
});
