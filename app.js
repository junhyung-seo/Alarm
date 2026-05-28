/**
 * Chronos - Premium Alarm & Clock Core Engine
 * Powered by Web Audio API & HTML5 LocalStorage
 */

document.addEventListener('DOMContentLoaded', () => {
  // State Management
  let alarms = JSON.parse(localStorage.getItem('chronos_alarms')) || [];
  let selectedDays = new Set();
  let audioContext = null;
  let activeOscillators = [];
  let alarmSoundInterval = null;
  let currentPlayingAlarm = null;
  let lastCheckedMinute = -1;

  // Runtime Alarm Trigger States
  let activeRingingAlarm = null;
  let snoozedAlarms = []; // { alarmId, triggerTime, label }

  // Stopwatch State
  let swStartTime = 0;
  let swElapsedTime = 0;
  let swIntervalId = null;
  let swLaps = [];
  let swLastLapTime = 0;

  // Timer State
  let timerDuration = 0; // Total seconds
  let timerRemaining = 0; // Remaining seconds
  let timerIntervalId = null;
  let timerIsPaused = false;
  const progressRingRadius = 95;
  const progressRingCircumference = 2 * Math.PI * progressRingRadius;

  // DOM Elements
  const clockTimeEl = document.getElementById('clock-time');
  const clockAmPmEl = document.getElementById('clock-ampm');
  const clockDateEl = document.getElementById('clock-date');
  
  const audioNoticeEl = document.getElementById('audio-notice');
  const btnEnableAudioEl = document.getElementById('btn-enable-audio');
  const audioStatusEl = document.getElementById('audio-status');
  
  const navTabs = document.querySelectorAll('.nav-tab');
  const tabPanels = document.querySelectorAll('.tab-panel');

  // Alarm Form Elements
  const alarmForm = document.getElementById('alarm-form');
  const alarmHourSelect = document.getElementById('alarm-hour');
  const alarmMinuteSelect = document.getElementById('alarm-minute');
  const alarmPeriodSelect = document.getElementById('alarm-period');
  const alarmSoundSelect = document.getElementById('alarm-sound');
  const alarmSnoozeSelect = document.getElementById('alarm-snooze');
  const alarmLabelInput = document.getElementById('alarm-label');
  const btnPreviewSound = document.getElementById('btn-preview-sound');
  const alarmsListContainer = document.getElementById('alarms-list');
  const alarmCountEl = document.getElementById('alarm-count');

  // Stopwatch DOM
  const swTimeEl = document.getElementById('stopwatch-time');
  const btnSwStart = document.getElementById('btn-sw-start');
  const btnSwLap = document.getElementById('btn-sw-lap');
  const btnSwReset = document.getElementById('btn-sw-reset');
  const lapListContainer = document.getElementById('lap-list');

  // Timer DOM
  const timerHoursSelect = document.getElementById('timer-hours');
  const timerMinutesSelect = document.getElementById('timer-minutes');
  const timerSecondsSelect = document.getElementById('timer-seconds');
  const btnTimerStart = document.getElementById('btn-timer-start');
  const timerSetupEl = document.getElementById('timer-setup');
  const timerRunningEl = document.getElementById('timer-running');
  const timerTimeEl = document.getElementById('timer-time');
  const timerProgressBar = document.getElementById('timer-progress-bar');
  const btnTimerPause = document.getElementById('btn-timer-pause');
  const btnTimerCancel = document.getElementById('btn-timer-cancel');

  // Overlay DOM
  const alarmOverlay = document.getElementById('alarm-overlay');
  const activeAlarmTitle = document.getElementById('active-alarm-title');
  const activeAlarmTime = document.getElementById('active-alarm-time');
  const btnAlarmSnooze = document.getElementById('btn-alarm-snooze');
  const btnAlarmDismiss = document.getElementById('btn-alarm-dismiss');

  // Toast
  const toastEl = document.getElementById('notification-toast');
  const toastMsgEl = document.getElementById('toast-message');

  // Initialize SVG Progress Bar Ring
  if (timerProgressBar) {
    timerProgressBar.style.strokeDasharray = `${progressRingCircumference} ${progressRingCircumference}`;
    timerProgressBar.style.strokeDashoffset = progressRingCircumference;
  }

  // Populate Dropdowns Helper
  function populateSelect(selectEl, maxVal, pad = true) {
    selectEl.innerHTML = '';
    for (let i = 0; i <= maxVal; i++) {
      const option = document.createElement('option');
      const valStr = pad ? String(i).padStart(2, '0') : String(i);
      option.value = i;
      option.textContent = valStr;
      selectEl.appendChild(option);
    }
  }

  // Populate HTML Form Fields
  function initFormFields() {
    // Populate hours (01-12)
    alarmHourSelect.innerHTML = '';
    for (let i = 1; i <= 12; i++) {
      const option = document.createElement('option');
      option.value = i;
      option.textContent = String(i).padStart(2, '0');
      alarmHourSelect.appendChild(option);
    }
    populateSelect(alarmMinuteSelect, 59);
    
    // Populate timer dropdowns
    populateSelect(timerHoursSelect, 23);
    populateSelect(timerMinutesSelect, 59);
    populateSelect(timerSecondsSelect, 59);

    // Set default timer selection
    timerMinutesSelect.value = 5;
  }
  initFormFields();

  // Show Toast
  function showToast(message) {
    toastMsgEl.textContent = message;
    toastEl.classList.remove('hidden');
    
    // Reset animation
    toastEl.style.animation = 'none';
    toastEl.offsetHeight; // trigger reflow
    toastEl.style.animation = null;

    setTimeout(() => {
      toastEl.classList.add('hidden');
    }, 3000);
  }

  /* ==========================================================================
     Web Audio API - Synthesizer Module
     ========================================================================== */
  function initAudioContext() {
    if (!audioContext) {
      audioContext = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (audioContext.state === 'suspended') {
      audioContext.resume();
    }
    
    // Request notification permission as well
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission();
    }

    // Update status
    audioStatusEl.querySelector('.status-indicator').classList.add('active');
    audioNoticeEl.classList.add('hidden');
  }

  // Set up listeners for first-interaction audio activation
  btnEnableAudioEl.addEventListener('click', initAudioContext);
  document.body.addEventListener('click', () => {
    if (audioContext && audioContext.state === 'suspended') {
      audioContext.resume();
    }
  }, { once: false });

  // Sound Synthesizer Engines
  function stopAllSounds() {
    if (alarmSoundInterval) {
      clearInterval(alarmSoundInterval);
      alarmSoundInterval = null;
    }
    activeOscillators.forEach(osc => {
      try { osc.stop(); } catch(e) {}
    });
    activeOscillators = [];
    currentPlayingAlarm = null;
  }

  function playSynthSound(type) {
    if (!audioContext) return;
    if (audioContext.state === 'suspended') audioContext.resume();
    
    stopAllSounds();
    currentPlayingAlarm = type;

    if (type === 'chime') {
      // Elegant wind chime sound (looping melody sequence)
      const playChimeNote = () => {
        const now = audioContext.currentTime;
        const freqs = [523.25, 659.25, 783.99, 987.77, 1046.50]; // C5, E5, G5, B5, C6
        const randomFreq = freqs[Math.floor(Math.random() * freqs.length)];
        
        const osc = audioContext.createOscillator();
        const gain = audioContext.createGain();
        
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(randomFreq, now);
        
        // Ring modulation for bell-like tone
        const oscMod = audioContext.createOscillator();
        oscMod.type = 'sine';
        oscMod.frequency.setValueAtTime(randomFreq * 1.5, now);
        
        gain.gain.setValueAtTime(0.15, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 1.8);
        
        osc.connect(gain);
        oscMod.connect(gain);
        gain.connect(audioContext.destination);
        
        osc.start(now);
        oscMod.start(now);
        osc.stop(now + 2.0);
        oscMod.stop(now + 2.0);
        
        activeOscillators.push(osc, oscMod);
      };
      
      playChimeNote();
      alarmSoundInterval = setInterval(playChimeNote, 800);

    } else if (type === 'digital') {
      // Classic digital alarm clock sound
      const playBeep = () => {
        const now = audioContext.currentTime;
        const osc1 = audioContext.createOscillator();
        const osc2 = audioContext.createOscillator();
        const gain = audioContext.createGain();

        osc1.type = 'square';
        osc1.frequency.setValueAtTime(880, now); // A5

        osc2.type = 'square';
        osc2.frequency.setValueAtTime(884, now); // De-tune beat frequency

        gain.gain.setValueAtTime(0.15, now);
        gain.gain.setValueAtTime(0.15, now + 0.15);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);

        osc1.connect(gain);
        osc2.connect(gain);
        gain.connect(audioContext.destination);

        osc1.start(now);
        osc2.start(now);
        osc1.stop(now + 0.3);
        osc2.stop(now + 0.3);

        activeOscillators.push(osc1, osc2);
      };

      playBeep();
      alarmSoundInterval = setInterval(playBeep, 500);

    } else if (type === 'synth') {
      // Peaceful progressive synth chord
      const chords = [
        [261.63, 329.63, 392.00, 493.88], // Cmaj7
        [349.23, 440.00, 523.25, 659.25], // Fmaj7
        [293.66, 349.23, 440.00, 523.25], // Dmin7
        [392.00, 493.88, 587.33, 698.46]  // G7
      ];
      let chordIndex = 0;

      const playChord = () => {
        const now = audioContext.currentTime;
        const currentChord = chords[chordIndex];
        chordIndex = (chordIndex + 1) % chords.length;

        currentChord.forEach(freq => {
          const osc = audioContext.createOscillator();
          const filter = audioContext.createBiquadFilter();
          const gain = audioContext.createGain();

          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(freq, now);

          // Sweep filter
          filter.type = 'lowpass';
          filter.frequency.setValueAtTime(200, now);
          filter.frequency.exponentialRampToValueAtTime(1200, now + 1.5);
          filter.Q.setValueAtTime(5, now);

          gain.gain.setValueAtTime(0.0, now);
          gain.gain.linearRampToValueAtTime(0.06, now + 0.8);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 2.8);

          osc.connect(filter);
          filter.connect(gain);
          gain.connect(audioContext.destination);

          osc.start(now);
          osc.stop(now + 3.0);
          activeOscillators.push(osc);
        });
      };

      playChord();
      alarmSoundInterval = setInterval(playChord, 3000);

    } else if (type === 'pulsar') {
      // Pulsar sci-fi beat
      const playPulsar = () => {
        const now = audioContext.currentTime;
        const osc = audioContext.createOscillator();
        const gain = audioContext.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(100, now);
        osc.frequency.exponentialRampToValueAtTime(600, now + 0.15);

        gain.gain.setValueAtTime(0.2, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);

        osc.connect(gain);
        gain.connect(audioContext.destination);

        osc.start(now);
        osc.stop(now + 0.25);
        activeOscillators.push(osc);
      };

      playPulsar();
      alarmSoundInterval = setInterval(playPulsar, 250);
    }
  }

  // Preview button sound play/stop toggle
  btnPreviewSound.addEventListener('click', () => {
    if (!audioContext) {
      initAudioContext();
    }
    
    const selectedSound = alarmSoundSelect.value;
    if (currentPlayingAlarm === selectedSound) {
      stopAllSounds();
      btnPreviewSound.textContent = '🔊';
      btnPreviewSound.classList.remove('active');
    } else {
      playSynthSound(selectedSound);
      btnPreviewSound.textContent = '⏹️';
      btnPreviewSound.classList.add('active');
      
      // Stop preview automatically after 4 seconds
      setTimeout(() => {
        if (currentPlayingAlarm === selectedSound) {
          stopAllSounds();
          btnPreviewSound.textContent = '🔊';
          btnPreviewSound.classList.remove('active');
        }
      }, 4000);
    }
  });


  /* ==========================================================================
     UI navigation (Tabs)
     ========================================================================== */
  navTabs.forEach(tab => {
    tab.addEventListener('click', () => {
      const targetPanelId = tab.getAttribute('data-tab');
      
      // Toggle active states
      navTabs.forEach(t => t.classList.remove('active'));
      tabPanels.forEach(p => p.classList.remove('active'));

      tab.classList.add('active');
      document.getElementById(targetPanelId).classList.add('active');
      
      // Stop preview audio if switching tabs
      if (currentPlayingAlarm && !activeRingingAlarm) {
        stopAllSounds();
        btnPreviewSound.textContent = '🔊';
        btnPreviewSound.classList.remove('active');
      }
    });
  });


  /* ==========================================================================
     Clock Engine & Alarm Scheduler
     ========================================================================== */
  function updateClock() {
    const now = new Date();
    let hours = now.getHours();
    const minutes = now.getMinutes();
    const seconds = now.getSeconds();
    const ampm = hours >= 12 ? 'PM' : 'AM';
    
    // 12-hour format display
    hours = hours % 12;
    hours = hours ? hours : 12; // '0' is rendered as '12'
    
    const hStr = String(hours).padStart(2, '0');
    const mStr = String(minutes).padStart(2, '0');
    const sStr = String(seconds).padStart(2, '0');
    
    clockTimeEl.textContent = `${hStr}:${mStr}:${sStr}`;
    clockAmPmEl.textContent = ampm;

    // Date formatting (2026년 05월 28일 목요일)
    const options = { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' };
    clockDateEl.textContent = now.toLocaleDateString('ko-KR', options);

    // Call scheduler check once a minute (or if minute changes)
    if (minutes !== lastCheckedMinute) {
      checkScheduler(now, hours, minutes, ampm);
      lastCheckedMinute = minutes;
    }
    
    // Check snoozed alarms every second (since they trigger on dynamic timestamps)
    checkSnoozeScheduler(now);
  }

  // Primary Alarm Match Scheduler
  function checkScheduler(nowDate, hours, minutes, ampm) {
    const dayOfWeek = nowDate.getDay(); // 0 = Sun, 1 = Mon ...
    
    alarms.forEach(alarm => {
      if (!alarm.enabled) return;

      const hourMatch = parseInt(alarm.hour) === hours;
      const minMatch = parseInt(alarm.minute) === minutes;
      const periodMatch = alarm.period === ampm;

      if (hourMatch && minMatch && periodMatch) {
        // Day match: Either no days (Once), or today in repeat days
        const isOnce = alarm.days.length === 0;
        const isTodayRepeated = alarm.days.includes(dayOfWeek);

        if (isOnce || isTodayRepeated) {
          triggerAlarm(alarm);
          
          if (isOnce) {
            // Disable one-time alarm
            alarm.enabled = false;
            saveAlarms();
            renderAlarmsList();
          }
        }
      }
    });
  }

  // Snoozed Alarms Scheduler
  function checkSnoozeScheduler(nowDate) {
    const nowMs = nowDate.getTime();
    
    // Find due snoozed alarms
    const dueSnoozes = snoozedAlarms.filter(sa => nowMs >= sa.triggerTime);
    
    if (dueSnoozes.length > 0) {
      // Remove triggered snoozes from active list
      snoozedAlarms = snoozedAlarms.filter(sa => nowMs < sa.triggerTime);
      
      // Trigger the first due snooze alarm (or combine)
      const dueAlarm = alarms.find(a => a.id === dueSnoozes[0].alarmId);
      if (dueAlarm) {
        // Retain original details but trigger now
        triggerAlarm(dueAlarm, true);
      }
    }
  }

  // Trigger Ringing Alarm UI & Audio
  function triggerAlarm(alarm, isSnoozedTrigger = false) {
    // Prevent double triggering overlay
    if (activeRingingAlarm) return;

    activeRingingAlarm = alarm;
    
    // Setup and show overlay
    activeAlarmTitle.textContent = alarm.label || '알람';
    activeAlarmTime.textContent = `${String(alarm.hour).padStart(2, '0')}:${String(alarm.minute).padStart(2, '0')} ${alarm.period}`;
    alarmOverlay.classList.remove('hidden');

    // Trigger Sound
    if (!audioContext) initAudioContext();
    playSynthSound(alarm.sound);

    // Send Desktop HTML5 Notification
    sendDesktopNotification(alarm);
  }

  // Desktop Notifications
  function sendDesktopNotification(alarm) {
    if (!('Notification' in window)) return;
    
    if (Notification.permission === 'granted') {
      const options = {
        body: `알람 시간입니다! (${alarm.label || '알람'})`,
        icon: 'favicon.ico', // fallback
        tag: 'chronos-alarm-' + alarm.id,
        requireInteraction: true
      };
      const notification = new Notification('⚡ Chronos 알람 ⚡', options);
      
      notification.onclick = () => {
        window.focus();
        dismissRingingAlarm();
        notification.close();
      };
    }
  }

  // Dismiss Action
  function dismissRingingAlarm() {
    if (!activeRingingAlarm) return;
    
    stopAllSounds();
    alarmOverlay.classList.add('hidden');
    
    // Clear dynamic snooze record if dismissed
    snoozedAlarms = snoozedAlarms.filter(sa => sa.alarmId !== activeRingingAlarm.id);
    
    showToast(`"${activeRingingAlarm.label || '알람'}" 해제 완료.`);
    activeRingingAlarm = null;
  }

  // Snooze Action
  function snoozeRingingAlarm() {
    if (!activeRingingAlarm) return;

    const snoozeMins = parseInt(activeRingingAlarm.snooze);
    if (snoozeMins <= 0) {
      dismissRingingAlarm();
      return;
    }

    stopAllSounds();
    alarmOverlay.classList.add('hidden');

    const triggerMs = Date.now() + snoozeMins * 60 * 1000;
    
    // Register snooze
    snoozedAlarms.push({
      alarmId: activeRingingAlarm.id,
      triggerTime: triggerMs,
      label: activeRingingAlarm.label
    });

    showToast(`"${activeRingingAlarm.label || '알람'}"이(가) ${snoozeMins}분 뒤에 다시 울립니다.`);
    activeRingingAlarm = null;
  }

  btnAlarmDismiss.addEventListener('click', dismissRingingAlarm);
  btnAlarmSnooze.addEventListener('click', snoozeRingingAlarm);

  // Run Clock ticking
  setInterval(updateClock, 100);


  /* ==========================================================================
     Alarm Management Logic
     ========================================================================== */
  
  // Weekday selection toggler UI
  const dayBtns = document.querySelectorAll('.day-btn');
  dayBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const dayIndex = parseInt(btn.getAttribute('data-day'));
      if (selectedDays.has(dayIndex)) {
        selectedDays.delete(dayIndex);
        btn.classList.remove('active');
      } else {
        selectedDays.add(dayIndex);
        btn.classList.add('active');
      }
    });
  });

  // Save/Load Alarms
  function saveAlarms() {
    localStorage.setItem('chronos_alarms', JSON.stringify(alarms));
  }

  // Render Alarms list helper
  function renderAlarmsList() {
    alarmsListContainer.innerHTML = '';
    alarmCountEl.textContent = alarms.length;

    if (alarms.length === 0) {
      alarmsListContainer.innerHTML = `
        <div class="empty-state">
          <p>등록된 알람이 없습니다.</p>
          <span>새로운 알람을 설정해보세요!</span>
        </div>
      `;
      return;
    }

    // Sort alarms: Period (AM/PM), Hour, Minute
    const sortedAlarms = [...alarms].sort((a, b) => {
      if (a.period !== b.period) return a.period === 'AM' ? -1 : 1;
      const hA = parseInt(a.hour) % 12;
      const hB = parseInt(b.hour) % 12;
      if (hA !== hB) return hA - hB;
      return parseInt(a.minute) - parseInt(b.minute);
    });

    sortedAlarms.forEach(alarm => {
      const item = document.createElement('div');
      item.className = `alarm-item ${alarm.enabled ? '' : 'disabled'}`;
      item.dataset.id = alarm.id;

      // Repeat days description
      const dayNames = ['일', '월', '화', '수', '목', '금', '토'];
      let daysText = '한 번';
      if (alarm.days.length === 7) {
        daysText = '매일';
      } else if (alarm.days.length > 0) {
        daysText = alarm.days.map(d => dayNames[d]).join(', ') + ' 반복';
      }

      const hStr = String(alarm.hour).padStart(2, '0');
      const mStr = String(alarm.minute).padStart(2, '0');

      item.innerHTML = `
        <div class="alarm-info">
          <div class="alarm-time-display">
            <span class="alarm-time-val">${hStr}:${mStr}</span>
            <span class="alarm-period-val">${alarm.period}</span>
          </div>
          <div class="alarm-meta">
            <span class="alarm-label-display">${alarm.label || '알람'}</span>
            <span class="alarm-days-display">📅 ${daysText}</span>
          </div>
        </div>
        <div class="alarm-actions">
          <label class="switch">
            <input type="checkbox" class="alarm-toggle" ${alarm.enabled ? 'checked' : ''}>
            <span class="slider"></span>
          </label>
          <button class="btn-delete" title="알람 삭제">❌</button>
        </div>
      `;

      // Wire events inside item
      const toggle = item.querySelector('.alarm-toggle');
      toggle.addEventListener('change', (e) => {
        alarm.enabled = e.target.checked;
        if (alarm.enabled) {
          item.classList.remove('disabled');
        } else {
          item.classList.add('disabled');
          // Clear any active snooze for this alarm if turned off
          snoozedAlarms = snoozedAlarms.filter(sa => sa.alarmId !== alarm.id);
        }
        saveAlarms();
      });

      const btnDel = item.querySelector('.btn-delete');
      btnDel.addEventListener('click', () => {
        deleteAlarm(alarm.id);
      });

      alarmsListContainer.appendChild(item);
    });
  }

  // Delete Alarm
  function deleteAlarm(id) {
    alarms = alarms.filter(a => a.id !== id);
    snoozedAlarms = snoozedAlarms.filter(sa => sa.alarmId !== id);
    saveAlarms();
    renderAlarmsList();
    showToast('알람이 삭제되었습니다.');
  }

  // Alarm Submit Handler
  alarmForm.addEventListener('submit', (e) => {
    e.preventDefault();

    const newAlarm = {
      id: Date.now(),
      hour: parseInt(alarmHourSelect.value),
      minute: parseInt(alarmMinuteSelect.value),
      period: alarmPeriodSelect.value,
      days: Array.from(selectedDays).sort(),
      sound: alarmSoundSelect.value,
      snooze: parseInt(alarmSnoozeSelect.value),
      label: alarmLabelInput.value.trim(),
      enabled: true
    };

    alarms.push(newAlarm);
    saveAlarms();
    renderAlarmsList();

    // Reset Form
    alarmLabelInput.value = '';
    selectedDays.clear();
    dayBtns.forEach(btn => btn.classList.remove('active'));
    
    showToast('새 알람이 성공적으로 추가되었습니다!');

    // Initialize Audio on Submit in case they haven't clicked
    if (!audioContext) initAudioContext();
  });

  // Render initial list
  renderAlarmsList();


  /* ==========================================================================
     Stopwatch Module
     ========================================================================== */
  function updateStopwatchUI() {
    const elapsed = Date.now() - swStartTime + swElapsedTime;
    
    const minutes = Math.floor(elapsed / 60000);
    const seconds = Math.floor((elapsed % 60000) / 1000);
    const centiseconds = Math.floor((elapsed % 1000) / 10);
    
    const mStr = String(minutes).padStart(2, '0');
    const sStr = String(seconds).padStart(2, '0');
    const cStr = String(centiseconds).padStart(2, '0');
    
    swTimeEl.textContent = `${mStr}:${sStr}.${cStr}`;
  }

  btnSwStart.addEventListener('click', () => {
    if (!audioContext) initAudioContext();

    if (swIntervalId) {
      // Pause
      clearInterval(swIntervalId);
      swIntervalId = null;
      swElapsedTime += Date.now() - swStartTime;
      
      btnSwStart.textContent = '시작';
      btnSwStart.className = 'btn-primary';
      btnSwLap.disabled = true;
      btnSwReset.disabled = false;
    } else {
      // Start
      swStartTime = Date.now();
      swIntervalId = setInterval(updateStopwatchUI, 10);
      
      btnSwStart.textContent = '일시정지';
      btnSwStart.className = 'btn-secondary';
      btnSwLap.disabled = false;
      btnSwReset.disabled = true;
    }
  });

  btnSwLap.addEventListener('click', () => {
    const elapsed = Date.now() - swStartTime + swElapsedTime;
    const lapNum = swLaps.length + 1;
    
    // Calculate split/diff
    const currentLapTime = elapsed - swLastLapTime;
    swLastLapTime = elapsed;

    const formatTime = (ms) => {
      const minutes = Math.floor(ms / 60000);
      const seconds = Math.floor((ms % 60000) / 1000);
      const centiseconds = Math.floor((ms % 1000) / 10);
      return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centiseconds).padStart(2, '0')}`;
    };

    const lapObj = {
      num: lapNum,
      time: formatTime(elapsed),
      diff: formatTime(currentLapTime)
    };

    swLaps.unshift(lapObj); // newest first
    renderLaps();
  });

  function renderLaps() {
    lapListContainer.innerHTML = '';
    
    if (swLaps.length === 0) {
      lapListContainer.innerHTML = '<div class="empty-state"><span>기록이 없습니다.</span></div>';
      return;
    }

    swLaps.forEach(lap => {
      const item = document.createElement('div');
      item.className = 'lap-item';
      item.innerHTML = `
        <span class="lap-num">랩 ${lap.num}</span>
        <span class="lap-val">${lap.time} <small style="color:var(--text-muted); font-size:0.75rem;">(+${lap.diff})</small></span>
      `;
      lapListContainer.appendChild(item);
    });
  }

  btnSwReset.addEventListener('click', () => {
    clearInterval(swIntervalId);
    swIntervalId = null;
    swStartTime = 0;
    swElapsedTime = 0;
    swLastLapTime = 0;
    swLaps = [];
    
    swTimeEl.textContent = '00:00.00';
    btnSwStart.textContent = '시작';
    btnSwStart.className = 'btn-primary';
    btnSwLap.disabled = true;
    btnSwReset.disabled = true;
    
    renderLaps();
  });


  /* ==========================================================================
     Timer Module
     ========================================================================== */
  function updateTimerRing(percent) {
    const offset = progressRingCircumference - (percent * progressRingCircumference);
    timerProgressBar.style.strokeDashoffset = offset;
  }

  function formatTimerDisplay(sec) {
    const hours = Math.floor(sec / 3600);
    const minutes = Math.floor((sec % 3600) / 60);
    const seconds = sec % 60;
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }

  function tickTimer() {
    if (timerRemaining <= 0) {
      timerComplete();
      return;
    }

    timerRemaining--;
    timerTimeEl.textContent = formatTimerDisplay(timerRemaining);
    
    const progressPercent = timerRemaining / timerDuration;
    updateTimerRing(progressPercent);
  }

  function startTimer(totalSeconds) {
    if (totalSeconds <= 0) return;

    if (!audioContext) initAudioContext();

    timerDuration = totalSeconds;
    timerRemaining = totalSeconds;
    timerIsPaused = false;

    // UI swap
    timerSetupEl.classList.add('hidden');
    timerRunningEl.classList.remove('hidden');

    timerTimeEl.textContent = formatTimerDisplay(timerRemaining);
    updateTimerRing(1.0); // full

    btnTimerPause.textContent = '일시정지';
    btnTimerPause.className = 'btn-primary';

    clearInterval(timerIntervalId);
    timerIntervalId = setInterval(tickTimer, 1000);
  }

  btnTimerStart.addEventListener('click', () => {
    const h = parseInt(timerHoursSelect.value) || 0;
    const m = parseInt(timerMinutesSelect.value) || 0;
    const s = parseInt(timerSecondsSelect.value) || 0;
    const totalSec = (h * 3600) + (m * 60) + s;
    
    if (totalSec <= 0) {
      showToast('타이머 시간을 설정해주세요.');
      return;
    }
    startTimer(totalSec);
  });

  // Presets listeners
  document.querySelectorAll('.preset-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const seconds = parseInt(btn.getAttribute('data-seconds'));
      startTimer(seconds);
    });
  });

  // Pause/Resume Toggle
  btnTimerPause.addEventListener('click', () => {
    if (timerIsPaused) {
      // Resume
      timerIsPaused = false;
      btnTimerPause.textContent = '일시정지';
      btnTimerPause.className = 'btn-primary';
      timerIntervalId = setInterval(tickTimer, 1000);
    } else {
      // Pause
      timerIsPaused = true;
      btnTimerPause.textContent = '재개';
      btnTimerPause.className = 'btn-secondary';
      clearInterval(timerIntervalId);
    }
  });

  // Cancel Timer
  btnTimerCancel.addEventListener('click', () => {
    clearInterval(timerIntervalId);
    timerIntervalId = null;
    timerDuration = 0;
    timerRemaining = 0;
    
    timerSetupEl.classList.remove('hidden');
    timerRunningEl.classList.add('hidden');
  });

  // Timer Alarm Ring Trigger
  function timerComplete() {
    clearInterval(timerIntervalId);
    timerIntervalId = null;

    // Return to setup page
    timerSetupEl.classList.remove('hidden');
    timerRunningEl.classList.add('hidden');

    // Trigger overlay alert specifically for timer
    triggerTimerAlert();
  }

  function triggerTimerAlert() {
    // Setup and show overlay with timer label
    activeAlarmTitle.textContent = '⏳ 타이머 완료!';
    activeAlarmTime.textContent = '설정된 타이머 시간이 완료되었습니다.';
    alarmOverlay.classList.remove('hidden');

    // Play high pitch double beep pulsing sound
    if (!audioContext) initAudioContext();
    
    // Play Pulsar beat for alarm feel
    playSynthSound('pulsar');

    // HTML5 Notification
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification('⏳ Chronos 타이머 완료!', {
        body: '타이머 설정 시간이 만료되었습니다!',
        requireInteraction: true
      });
    }
  }
});
