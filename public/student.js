document.addEventListener('DOMContentLoaded', async () => {
  const loginPanel = document.getElementById('login-panel');
  const debatePanel = document.getElementById('debate-panel');
  const resultPanel = document.getElementById('result-panel');
  const studentNameSelect = document.getElementById('student-name');
  const studentRoleSelect = document.getElementById('student-role');
  const startBtn = document.getElementById('start-btn');
  const chatBox = document.getElementById('chat-box');
  const chatInput = document.getElementById('chat-input');
  const sendBtn = document.getElementById('send-btn');
  const helpBtn = document.getElementById('help-btn');
  const topicDisplay = document.getElementById('topic-display');
  const roleDisplay = document.getElementById('role-display');
  const timerDisplay = document.getElementById('timer-display');
  const scoringContent = document.getElementById('scoring-content');

  let socket = null;

  // Load students
  try {
    const res = await fetch('/api/students');
    const students = await res.json();
    students.forEach(name => {
      const option = document.createElement('option');
      option.value = name;
      option.textContent = name;
      studentNameSelect.appendChild(option);
    });
  } catch (e) {
    console.error('Failed to load students:', e);
  }

  startBtn.addEventListener('click', () => {
    const name = studentNameSelect.value;
    const role = studentRoleSelect.value;

    if (!name || !role) {
      alert('이름과 역할을 모두 선택해주세요.');
      return;
    }

    // Initialize Socket
    socket = io();

    socket.emit('student-join', { name, role });

    socket.on('admin-config', ({ config }) => {
      topicDisplay.textContent = `논제: ${config.topic}`;
      roleDisplay.textContent = `나의 입장: ${role}`;
    });

    socket.on('chat-message', (msg) => {
      appendMessage(msg.sender, msg.content);
    });

    socket.on('timer-tick', ({ remainingTime }) => {
      const m = Math.floor(remainingTime / 60).toString().padStart(2, '0');
      const s = (remainingTime % 60).toString().padStart(2, '0');
      timerDisplay.textContent = `${m}:${s}`;
      if (remainingTime <= 60) {
        timerDisplay.style.color = 'var(--danger)';
      }
    });

    socket.on('timer-end', () => {
      timerDisplay.textContent = '00:00';
      document.getElementById('input-area').style.display = 'none';
      appendMessage('bot', '토론이 종료되었습니다. AI가 평가를 진행 중입니다. 잠시만 기다려주세요...');
    });

    socket.on('scoring-result', (resultMarkdown) => {
      debatePanel.style.display = 'none';
      resultPanel.style.display = 'block';
      scoringContent.innerHTML = marked.parse(resultMarkdown);
    });

    socket.on('help-count', (count) => {
      helpBtn.textContent = `힌트 (${count}/3)`;
      if (count <= 0) helpBtn.disabled = true;
    });

    socket.on('help-response', (hintText) => {
      // Append hint as a system message
      const hintDiv = document.createElement('div');
      hintDiv.className = 'msg bot';
      hintDiv.style.background = 'rgba(16, 185, 129, 0.2)'; // Green tint
      hintDiv.style.color = '#fff';
      hintDiv.innerHTML = `<strong>💡 힌트:</strong> ${hintText}`;
      chatBox.appendChild(hintDiv);
      chatBox.scrollTop = chatBox.scrollHeight;
    });

    socket.on('warning', (warningText) => {
      alert(`⚠️ 경고: ${warningText}`);
    });

    // Switch panels
    loginPanel.style.display = 'none';
    debatePanel.style.display = 'block';
  });

  function appendMessage(sender, content) {
    const div = document.createElement('div');
    div.className = `msg ${sender}`;
    div.textContent = content;
    chatBox.appendChild(div);
    chatBox.scrollTop = chatBox.scrollHeight;
  }

  function sendMessage() {
    const text = chatInput.value.trim();
    if (!text || !socket) return;
    
    // Optimistic UI update (the server will not broadcast student messages back to themselves, only bots)
    appendMessage('student', text);
    socket.emit('student-message', text);
    chatInput.value = '';
  }

  sendBtn.addEventListener('click', sendMessage);
  chatInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') sendMessage();
  });

  helpBtn.addEventListener('click', () => {
    if (!socket) return;
    socket.emit('request-help');
  });
});
