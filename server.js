require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const axios = require('axios');
const { parse } = require('csv-parse/sync');
const { GoogleGenAI } = require('@google/genai');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const GOOGLE_SHEETS_URL = 'https://docs.google.com/spreadsheets/d/1e2OlIC_tCNb6Sl_K_-VTG24voq1aGuGm9tRrFFLgvWU/export?format=csv';

let cachedStudents = [];

// Admin Configuration
let adminConfig = {
    topic: "동물원은 폐지되어야 한다.",
    timeLimitSeconds: 600, // 10 minutes
    timerMode: 'individual' // 'individual' or 'global'
};

// Global timer state
let globalTimerInterval = null;
let globalRemainingTime = 600;

// Active students state
let activeStudents = {};

// Basic profanity list for simple filtering
const badWords = ['시발', '씨발', '개새끼', '병신', '지랄', '좆', '존나', '새끼', '미친'];

async function fetchStudents() {
    try {
        const response = await axios.get(GOOGLE_SHEETS_URL);
        const records = parse(response.data, { columns: true, skip_empty_lines: true });
        cachedStudents = records.filter(row => row['이름'] && row['이름'].trim() !== '').map(row => row['이름']);
        console.log('Students loaded:', cachedStudents);
    } catch (error) {
        console.error('Error fetching students:', error);
    }
}

fetchStudents();

app.get('/api/students', (req, res) => {
    res.json(cachedStudents);
});

app.get('/admin', (req, res) => {
    res.sendFile(__dirname + '/public/admin.html');
});

// Broadcast admin config to all
function broadcastAdminConfig() {
    io.emit('admin-config', { config: adminConfig, globalRemainingTime });
}

// Function to handle global timer
function startGlobalTimer() {
    if (globalTimerInterval) clearInterval(globalTimerInterval);
    globalRemainingTime = adminConfig.timeLimitSeconds;
    globalTimerInterval = setInterval(() => {
        if (globalRemainingTime > 0) {
            globalRemainingTime--;
            io.emit('timer-tick', { remainingTime: globalRemainingTime, mode: 'global' });
        } else {
            clearInterval(globalTimerInterval);
            io.emit('timer-end', { mode: 'global' });
            endDebateGlobally();
        }
    }, 1000);
}

function startIndividualTimer(socketId) {
    const student = activeStudents[socketId];
    if (!student) return;
    
    if (student.timerInterval) clearInterval(student.timerInterval);
    student.remainingTime = adminConfig.timeLimitSeconds;
    
    student.timerInterval = setInterval(() => {
        if (student.remainingTime > 0) {
            student.remainingTime--;
            io.to(socketId).emit('timer-tick', { remainingTime: student.remainingTime, mode: 'individual' });
        } else {
            clearInterval(student.timerInterval);
            io.to(socketId).emit('timer-end', { mode: 'individual' });
            endDebate(socketId);
        }
    }, 1000);
}

function stopIndividualTimer(socketId) {
    const student = activeStudents[socketId];
    if (student && student.timerInterval) {
        clearInterval(student.timerInterval);
    }
}

async function getGeminiResponse(student, message) {
    try {
        const response = await student.chat.sendMessage({ message });
        return response.text;
    } catch (error) {
        console.error('Gemini API Error:', error);
        return "미안해, 지금은 대답하기가 어려워. 다시 한 번 말해줄래?";
    }
}

async function getGeminiHelp(student) {
    try {
         const helpPrompt = `현재 논제는 "${adminConfig.topic}"이고, 학생의 입장은 "${student.role}"(찬성/반대 중 하나)이야. 상대방(너)은 방금 전에 "${student.messages[student.messages.length-1]?.content || '주장'}"이라고 말했어. 학생이 다음에 어떤 말로 반박하면 좋을지, 핵심적인 주장이나 근거를 3문장 이내로 힌트를 줘.`;
         const response = await ai.models.generateContent({
             model: 'gemini-2.5-flash',
             contents: helpPrompt
         });
         return response.text;
    } catch(error) {
         console.error('Gemini Help Error:', error);
         return "힌트를 생성하는 데 실패했어. 다시 시도해봐.";
    }
}

async function endDebate(socketId) {
    const student = activeStudents[socketId];
    if (!student) return;
    
    const formattedHistory = student.messages.map(m => `${m.sender === 'student' ? '학생' : '챗봇'}: ${m.content}`).join('\n');
    
    const scoringPrompt = `
    다음은 "${adminConfig.topic}"에 대한 학생(${student.role}측)과 챗봇의 토론 내용입니다.
    이 내용을 바탕으로 초등학교 6학년 수준의 토론 평가를 진행해주세요.
    
    [토론 내용]
    ${formattedHistory}
    
    [평가 기준] - 각 기준별로 10점 만점 (총 90점) + 종합 태도 점수 10점 (총합 100점)
    1. 일관되고 알기 쉽게 주장하는가?
    2. 타당한 근거와 예를 바탕으로 주장하는가?
    3. 문제점을 찾아 알기 쉽게 심문하는가?
    4. 상대 주장과 근거의 모순을 지적하는가?
    5. 이야기하는 자세나 태도는 바르고 정중한가?
    6. 양측의 입론 반론 내용을 요약하는가?
    7. 상대측의 약점과 우리측의 강점을 드러내는가?
    8. 논제에서 벗어나지 않고 설득력이 있는가?
    9. 이야기 요점과 자기의 언어로 주장을 펼치는가?
    
    위 9가지 기준에 대해 각각 점수를 매기고, 짧은 피드백을 작성한 뒤 최종 총점을 알려주세요.
    형식은 다음과 같이 Markdown 형태로 작성해주세요.
    
    ### 토론 평가 결과 (총점: 00점)
    
    1. 일관성 (00/10): 피드백 내용...
    2. 타당한 근거 (00/10): 피드백 내용...
    (이하 생략)
    
    **종합 피드백**: ...
    `;
    
    try {
        const response = await ai.models.generateContent({
            model: 'gemini-2.5-flash',
            contents: scoringPrompt
        });
        io.to(socketId).emit('scoring-result', response.text);
    } catch(error) {
        console.error('Scoring error:', error);
        io.to(socketId).emit('scoring-result', '채점 중 오류가 발생했습니다.');
    }
}

function endDebateGlobally() {
    for (const socketId in activeStudents) {
        endDebate(socketId);
    }
}

io.on('connection', (socket) => {
    console.log('A user connected:', socket.id);

    // Provide initial config
    socket.emit('admin-config', { config: adminConfig, globalRemainingTime });

    socket.on('admin-join', (password) => {
        if (password === 'admin123') {
            socket.join('admins');
            socket.emit('admin-init', { activeStudents, config: adminConfig });
        } else {
            socket.emit('admin-error', '비밀번호가 틀렸습니다.');
        }
    });

    socket.on('admin-update-config', (newConfig) => {
        const oldMode = adminConfig.timerMode;
        adminConfig = { ...adminConfig, ...newConfig };
        broadcastAdminConfig();
        
        if (adminConfig.timerMode === 'global' && oldMode !== 'global') {
            // Stop individual timers, start global
            for(let id in activeStudents) stopIndividualTimer(id);
            startGlobalTimer();
        } else if (adminConfig.timerMode === 'individual' && oldMode !== 'individual') {
            if(globalTimerInterval) clearInterval(globalTimerInterval);
            for(let id in activeStudents) startIndividualTimer(id);
        } else if (adminConfig.timerMode === 'global') {
            // Update remaining time if global
            globalRemainingTime = adminConfig.timeLimitSeconds;
        } else {
            // Update individual times
            for(let id in activeStudents) {
                activeStudents[id].remainingTime = adminConfig.timeLimitSeconds;
            }
        }
    });

    socket.on('student-join', async ({ name, role }) => {
        const botRole = role === '찬성' ? '반대' : '찬성';
        const systemInstruction = `너는 초등학교 6학년 학생과 토론을 진행하는 챗봇이야. 논제는 "${adminConfig.topic}"이고, 너의 입장은 "${botRole}"이야. 학생의 입장은 "${role}"이야. 초등학교 6학년 수준에 맞는 어휘와 논리적 근거를 들어서 토론을 진행해줘. 너무 길지 않게 3~4문장으로 핵심만 말해. 처음에 인사와 함께 너의 입장을 짧게 밝히며 시작해.`;
        
        try {
            const chat = ai.chats.create({
                model: 'gemini-2.5-flash',
                config: { systemInstruction }
            });

            activeStudents[socket.id] = {
                name,
                role,
                chat,
                messages: [],
                helpCount: 3,
                remainingTime: adminConfig.timeLimitSeconds,
                timerInterval: null
            };

            if (adminConfig.timerMode === 'individual') {
                startIndividualTimer(socket.id);
            }

            io.to('admins').emit('student-joined', { socketId: socket.id, name, role });

            // Send initial bot message
            const botResponse = await getGeminiResponse(activeStudents[socket.id], "안녕! 토론을 시작하자.");
            activeStudents[socket.id].messages.push({ sender: 'bot', content: botResponse });
            socket.emit('chat-message', { sender: 'bot', content: botResponse });
            io.to('admins').emit('student-chat-update', { socketId: socket.id, message: { sender: 'bot', content: botResponse } });

        } catch(error) {
            console.error(error);
            socket.emit('error', '챗봇 초기화에 실패했습니다.');
        }
    });

    socket.on('student-message', async (messageContent) => {
        const student = activeStudents[socket.id];
        if (!student) return;

        // Check for profanity
        const isProfane = badWords.some(word => messageContent.includes(word));
        if (isProfane) {
            io.to('admins').emit('red-alert', { name: student.name, message: messageContent });
            socket.emit('warning', '바르고 고운 말을 사용해주세요!');
            return; // Prevent sending bad words to the bot
        }

        const msgObj = { sender: 'student', content: messageContent };
        student.messages.push(msgObj);
        io.to('admins').emit('student-chat-update', { socketId: socket.id, message: msgObj });

        // Get bot response
        const botResponse = await getGeminiResponse(student, messageContent);
        const botMsgObj = { sender: 'bot', content: botResponse };
        student.messages.push(botMsgObj);
        
        socket.emit('chat-message', botMsgObj);
        io.to('admins').emit('student-chat-update', { socketId: socket.id, message: botMsgObj });
    });

    socket.on('request-help', async () => {
        const student = activeStudents[socket.id];
        if (!student || student.helpCount <= 0) return;

        student.helpCount--;
        socket.emit('help-count', student.helpCount);

        const helpText = await getGeminiHelp(student);
        socket.emit('help-response', helpText);
    });

    socket.on('disconnect', () => {
        stopIndividualTimer(socket.id);
        if (activeStudents[socket.id]) {
            io.to('admins').emit('student-left', socket.id);
            delete activeStudents[socket.id];
        }
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`Server listening on port ${PORT}`);
});
