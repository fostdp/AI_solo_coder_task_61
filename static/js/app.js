// 全局变量
let rooms = [];
let bookings = [];
let currentBookerName = '';
let notificationsEnabled = false;
const WORK_START = 8;
const WORK_END = 20;
const TIME_SLOTS = 24;

// DOM 元素
const timelineHeader = document.getElementById('timeline-header');
const roomsContainer = document.getElementById('rooms-container');
const currentDateEl = document.getElementById('current-date');
const currentTimeEl = document.getElementById('current-time');
const bookingModal = document.getElementById('booking-modal');
const bookingForm = document.getElementById('booking-form');
const btnCancel = document.getElementById('btn-cancel');
const btnRefresh = document.getElementById('btn-refresh');
const btnNotification = document.getElementById('btn-notification');
const toast = document.getElementById('toast');

// 统计相关元素
const statsRange = document.getElementById('stats-range');
const customDateInputs = document.getElementById('custom-date-inputs');
const statsStartDate = document.getElementById('stats-start-date');
const statsEndDate = document.getElementById('stats-end-date');
const btnLoadStats = document.getElementById('btn-load-stats');

// 重复预订相关元素
const recurringRadioNone = document.querySelector('input[name="recurring"][value="none"]');
const recurringRadioWeekly = document.querySelector('input[name="recurring"][value="weekly"]');
const recurringWeeksContainer = document.getElementById('recurring-weeks-container');
const recurringWeeksSelect = document.getElementById('modal-recurring-weeks');
const recurringPreview = document.getElementById('recurring-preview');

// 当前预订上下文
let currentBookingContext = {
    room: null,
    slotIndex: 0,
    startDate: null
};

// 已发送通知的预订ID集合（防止重复通知）
const notifiedBookings = new Set();

// 初始化
document.addEventListener('DOMContentLoaded', init);

function init() {
    updateDateTime();
    setInterval(updateDateTime, 1000);
    generateTimeline();
    loadData();
    setupEventListeners();
    setInterval(loadData, 5000);
    setInterval(checkReminders, 30000);
    
    checkNotificationPermission();
}

// 检查通知权限
function checkNotificationPermission() {
    if (!('Notification' in window)) {
        console.log('浏览器不支持通知');
        return;
    }
    
    if (Notification.permission === 'granted') {
        notificationsEnabled = true;
        updateNotificationButtonUI();
    }
}

// 请求通知权限
async function requestNotificationPermission() {
    if (!('Notification' in window)) {
        showToast('您的浏览器不支持通知功能', 'error');
        return;
    }
    
    try {
        const permission = await Notification.requestPermission();
        if (permission === 'granted') {
            notificationsEnabled = true;
            showToast('通知已开启，预订开始前10分钟会收到提醒', 'success');
            updateNotificationButtonUI();
        } else {
            showToast('通知权限被拒绝', 'error');
        }
    } catch (error) {
        console.error('请求通知权限失败:', error);
        showToast('请求通知权限失败', 'error');
    }
}

// 更新通知按钮UI
function updateNotificationButtonUI() {
    if (btnNotification) {
        if (notificationsEnabled) {
            btnNotification.classList.add('active');
            btnNotification.title = '通知已开启';
        } else {
            btnNotification.classList.remove('active');
            btnNotification.title = '开启通知提醒';
        }
    }
}

// 发送浏览器通知
function sendBrowserNotification(booking, room) {
    if (!notificationsEnabled || !('Notification' in window)) {
        return;
    }
    
    if (notifiedBookings.has(booking.id)) {
        return;
    }
    
    notifiedBookings.add(booking.id);
    
    const notification = new Notification('会议室预订提醒', {
        body: `${room.name} 将在 ${booking.start_time} 开始会议\n预订人: ${booking.booker_name}`,
        icon: '🏢',
        tag: `booking_${booking.id}`
    });
    
    notification.onclick = () => {
        window.focus();
        notification.close();
    };
}

// 检查提醒
function checkReminders() {
    const now = new Date();
    const today = now.toISOString().split('T')[0];
    
    bookings.forEach(booking => {
        if (booking.date !== today) {
            return;
        }
        
        const [startHour, startMin] = booking.start_time.split(':').map(Number);
        const bookingTime = new Date();
        bookingTime.setHours(startHour, startMin, 0, 0);
        
        const diffMinutes = (bookingTime - now) / (1000 * 60);
        
        if (diffMinutes > 0 && diffMinutes <= 10) {
            const room = rooms.find(r => r.id === booking.room_id);
            if (room) {
                markRemindingSlot(booking, room);
                
                if (booking.booker_name === currentBookerName && currentBookerName) {
                    sendBrowserNotification(booking, room);
                }
            }
        }
    });
}

// 标记提醒时段
function markRemindingSlot(booking, room) {
    const [startHour, startMin] = booking.start_time.split(':').map(Number);
    const [endHour, endMin] = booking.end_time.split(':').map(Number);
    
    const startSlotIdx = (startHour - WORK_START) * 2 + (startMin >= 30 ? 1 : 0);
    const endSlotIdx = (endHour - WORK_START) * 2 + (endMin > 30 ? 1 : 0);
    
    const roomRows = document.querySelectorAll('.room-row');
    roomRows.forEach(row => {
        if (parseInt(row.dataset.roomId) === room.id) {
            const timeSlots = row.querySelectorAll('.time-slot-cell');
            for (let i = startSlotIdx; i < endSlotIdx && i < timeSlots.length; i++) {
                timeSlots[i].classList.add('reminding');
            }
        }
    });
}

// 更新日期时间显示
function updateDateTime() {
    const now = new Date();
    
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const weekDays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
    const weekDay = weekDays[now.getDay()];
    currentDateEl.textContent = `${year}年${month}月${day}日 ${weekDay}`;
    
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    const seconds = String(now.getSeconds()).padStart(2, '0');
    currentTimeEl.textContent = `${hours}:${minutes}:${seconds}`;
    
    updateCurrentTimeIndicator();
}

// 生成时间轴
function generateTimeline() {
    timelineHeader.innerHTML = '';
    
    const roomLabel = document.createElement('div');
    roomLabel.className = 'room-label';
    roomLabel.textContent = '会议室';
    timelineHeader.appendChild(roomLabel);
    
    for (let i = 0; i < TIME_SLOTS; i++) {
        const hours = Math.floor(WORK_START + i * 0.5);
        const minutes = (i % 2) * 30;
        const timeStr = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
        
        const timeSlot = document.createElement('div');
        timeSlot.className = 'time-slot';
        timeSlot.textContent = timeStr;
        timelineHeader.appendChild(timeSlot);
    }
}

// 加载数据
async function loadData(showLoading = false) {
    if (showLoading && btnRefresh) {
        btnRefresh.classList.add('loading');
    }
    
    try {
        const [roomsResponse, bookingsResponse] = await Promise.all([
            fetch('/api/rooms'),
            fetch('/api/bookings')
        ]);
        
        if (roomsResponse.ok) {
            rooms = await roomsResponse.json();
        }
        
        if (bookingsResponse.ok) {
            bookings = await bookingsResponse.json();
        }
        
        renderRooms();
        
        if (showLoading) {
            showToast('数据已刷新', 'success');
        }
        
        checkReminders();
    } catch (error) {
        console.error('加载数据失败:', error);
        if (showLoading) {
            showToast('加载数据失败，请稍后重试', 'error');
        }
    } finally {
        if (showLoading && btnRefresh) {
            btnRefresh.classList.remove('loading');
        }
    }
}

// 渲染会议室
function renderRooms() {
    roomsContainer.innerHTML = '';
    
    rooms.forEach(room => {
        const roomRow = document.createElement('div');
        roomRow.className = 'room-row';
        roomRow.dataset.roomId = room.id;
        
        const roomInfo = document.createElement('div');
        roomInfo.className = 'room-info';
        roomInfo.innerHTML = `
            <div class="room-name">${room.name}</div>
            <div class="room-capacity">容纳 ${room.capacity} 人</div>
        `;
        roomRow.appendChild(roomInfo);
        
        const roomBookings = bookings.filter(b => b.room_id === room.id);
        
        for (let i = 0; i < TIME_SLOTS; i++) {
            const timeSlot = document.createElement('div');
            timeSlot.className = 'time-slot-cell';
            timeSlot.dataset.slotIndex = i;
            timeSlot.dataset.roomId = room.id;
            
            const booking = getBookingForSlot(roomBookings, i);
            
            if (booking) {
                timeSlot.classList.add('booked');
                const recurringTag = booking.recurring_id ? '<span class="recurring-tag">循环</span>' : '';
                timeSlot.innerHTML = `
                    <div class="booking-info">${booking.booker_name}</div>
                    <div class="booking-details">
                        <div><strong>${booking.booker_name}</strong>${recurringTag}</div>
                        <div>时间: ${booking.start_time} - ${booking.end_time}</div>
                        ${booking.purpose ? `<div>用途: ${booking.purpose}</div>` : ''}
                    </div>
                `;
            } else {
                timeSlot.addEventListener('click', () => openBookingModal(room, i));
            }
            
            roomRow.appendChild(timeSlot);
        }
        
        roomsContainer.appendChild(roomRow);
    });
}

// 获取指定时段的预订
function getBookingForSlot(roomBookings, slotIndex) {
    const slotStart = WORK_START + slotIndex * 0.5;
    const slotEnd = slotStart + 0.5;
    
    for (const booking of roomBookings) {
        const [bookingStartHour, bookingStartMin] = booking.start_time.split(':').map(Number);
        const [bookingEndHour, bookingEndMin] = booking.end_time.split(':').map(Number);
        
        const bookingStart = bookingStartHour + bookingStartMin / 60;
        const bookingEnd = bookingEndHour + bookingEndMin / 60;
        
        if (slotStart < bookingEnd && slotEnd > bookingStart) {
            return booking;
        }
    }
    
    return null;
}

// 更新当前时间指示器
function updateCurrentTimeIndicator() {
    const oldIndicator = document.querySelector('.current-time-indicator');
    if (oldIndicator) {
        oldIndicator.remove();
    }
    
    const now = new Date();
    const hours = now.getHours();
    const minutes = now.getMinutes();
    
    if (hours >= WORK_START && hours < WORK_END) {
        const timelineContainer = document.querySelector('.timeline-container');
        if (!timelineContainer) return;
        
        const indicator = document.createElement('div');
        indicator.className = 'current-time-indicator';
        
        const totalMinutes = (hours - WORK_START) * 60 + minutes;
        const totalWorkMinutes = (WORK_END - WORK_START) * 60;
        const percentage = (totalMinutes / totalWorkMinutes) * 100;
        
        indicator.style.left = `calc(220px + ${percentage}% * (100% - 220px) / 100%)`;
        
        timelineContainer.appendChild(indicator);
    }
}

// 打开预订对话框
function openBookingModal(room, slotIndex) {
    const modalRoomName = document.getElementById('modal-room-name');
    const modalRoomId = document.getElementById('modal-room-id');
    const modalDate = document.getElementById('modal-date');
    const modalStartTime = document.getElementById('modal-start-time');
    const modalEndTime = document.getElementById('modal-end-time');
    const modalBookerName = document.getElementById('modal-booker-name');
    const modalPurpose = document.getElementById('modal-purpose');
    
    currentBookingContext = {
        room: room,
        slotIndex: slotIndex,
        startDate: new Date()
    };
    
    modalRoomName.value = room.name;
    modalRoomId.value = room.id;
    
    const today = new Date();
    const dateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    modalDate.value = dateStr;
    
    const startHour = Math.floor(WORK_START + slotIndex * 0.5);
    const startMin = (slotIndex % 2) * 30;
    const startTimeStr = `${String(startHour).padStart(2, '0')}:${String(startMin).padStart(2, '0')}`;
    modalStartTime.value = startTimeStr;
    
    modalEndTime.innerHTML = '';
    for (let i = slotIndex + 1; i <= TIME_SLOTS; i++) {
        const endHour = Math.floor(WORK_START + i * 0.5);
        const endMin = (i % 2) * 30;
        const endTimeStr = `${String(endHour).padStart(2, '0')}:${String(endMin).padStart(2, '0')}`;
        
        const option = document.createElement('option');
        option.value = endTimeStr;
        option.textContent = endTimeStr;
        
        if (i === slotIndex + 1) {
            option.selected = true;
        }
        
        modalEndTime.appendChild(option);
    }
    
    if (currentBookerName) {
        modalBookerName.value = currentBookerName;
    } else {
        modalBookerName.value = '';
    }
    modalPurpose.value = '';
    
    if (recurringRadioNone) {
        recurringRadioNone.checked = true;
    }
    if (recurringWeeksContainer) {
        recurringWeeksContainer.classList.add('hidden');
    }
    
    bookingModal.classList.add('active');
}

// 关闭预订对话框
function closeBookingModal() {
    bookingModal.classList.remove('active');
}

// 更新重复预订预览
function updateRecurringPreview() {
    if (!recurringPreview || !currentBookingContext.startDate) {
        return;
    }
    
    const weeks = parseInt(recurringWeeksSelect ? recurringWeeksSelect.value : 4);
    const weekDays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    
    const dates = [];
    for (let i = 0; i < weeks; i++) {
        const date = new Date(currentBookingContext.startDate);
        date.setDate(date.getDate() + i * 7);
        const dayOfWeek = weekDays[date.getDay()];
        dates.push(`${date.getMonth() + 1}月${date.getDate()}日 (${dayOfWeek})`);
    }
    
    recurringPreview.innerHTML = `将预订以下日期：<br>${dates.join('、')}`;
}

// 提交预订
async function submitBooking(e) {
    e.preventDefault();
    
    const roomId = document.getElementById('modal-room-id').value;
    const date = document.getElementById('modal-date').value;
    const startTime = document.getElementById('modal-start-time').value;
    const endTime = document.getElementById('modal-end-time').value;
    const bookerName = document.getElementById('modal-booker-name').value.trim();
    const purpose = document.getElementById('modal-purpose').value.trim();
    
    const isRecurring = recurringRadioWeekly ? recurringRadioWeekly.checked : false;
    const recurringWeeks = parseInt(recurringWeeksSelect ? recurringWeeksSelect.value : 1);
    
    if (!bookerName) {
        showToast('请输入预订人姓名', 'error');
        return;
    }
    
    if (startTime === endTime) {
        showToast('开始时间不能等于结束时间', 'error');
        return;
    }
    
    const [startHour, startMin] = startTime.split(':').map(Number);
    const [endHour, endMin] = endTime.split(':').map(Number);
    const startMinutes = startHour * 60 + startMin;
    const endMinutes = endHour * 60 + endMin;
    
    if (startMinutes >= endMinutes) {
        showToast('开始时间必须早于结束时间', 'error');
        return;
    }
    
    if (endMinutes - startMinutes < 30) {
        showToast('预订时间至少需要30分钟', 'error');
        return;
    }
    
    currentBookerName = bookerName;
    
    try {
        const requestData = {
            room_id: parseInt(roomId),
            date: date,
            start_time: startTime,
            end_time: endTime,
            booker_name: bookerName,
            purpose: purpose
        };
        
        if (isRecurring) {
            requestData.is_recurring = true;
            requestData.recurring_weeks = recurringWeeks;
        }
        
        const response = await fetch('/api/book', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(requestData)
        });
        
        const result = await response.json();
        
        if (response.ok) {
            const bookingCount = result.bookings ? result.bookings.length : 1;
            showToast(`预订成功！共创建 ${bookingCount} 个预订`, 'success');
            closeBookingModal();
            loadData();
        } else {
            let errorMsg = result.error || '预订失败';
            if (result.conflict) {
                if (result.conflict.date) {
                    errorMsg = `日期 ${result.conflict.date} 时段已被 ${result.conflict.booker_name} 预订 (${result.conflict.start_time} - ${result.conflict.end_time})`;
                } else {
                    errorMsg = `该时段已被 ${result.conflict.booker_name} 预订 (${result.conflict.start_time} - ${result.conflict.end_time})`;
                }
            }
            showToast(errorMsg, 'error');
        }
    } catch (error) {
        console.error('预订失败:', error);
        showToast('预订失败，请稍后重试', 'error');
    }
}

// 加载统计数据
async function loadStats(startDate = null, endDate = null) {
    try {
        let url = '/api/stats/summary';
        const params = new URLSearchParams();
        
        if (startDate) params.append('start_date', startDate);
        if (endDate) params.append('end_date', endDate);
        
        const queryString = params.toString();
        if (queryString) {
            url += `?${queryString}`;
        }
        
        const response = await fetch(url);
        if (response.ok) {
            const data = await response.json();
            renderStatsSummary(data);
        }
        
        const [roomStatsResponse, timeSlotStatsResponse] = await Promise.all([
            fetch('/api/stats/rooms' + (queryString ? `?${queryString}` : '')),
            fetch('/api/stats/time-slots' + (queryString ? `?${queryString}` : ''))
        ]);
        
        if (roomStatsResponse.ok) {
            const roomStatsData = await roomStatsResponse.json();
            renderRoomStats(roomStatsData);
        }
        
        if (timeSlotStatsResponse.ok) {
            const timeSlotStatsData = await timeSlotStatsResponse.json();
            renderTimeSlotStats(timeSlotStatsData);
        }
    } catch (error) {
        console.error('加载统计数据失败:', error);
        showToast('加载统计数据失败', 'error');
    }
}

// 渲染统计摘要
function renderStatsSummary(data) {
    const statTotalBookings = document.getElementById('stat-total-bookings');
    const statTotalRooms = document.getElementById('stat-total-rooms');
    const statMostUsedRoom = document.getElementById('stat-most-used-room');
    const statMostPopularSlot = document.getElementById('stat-most-popular-slot');
    
    if (statTotalBookings) {
        statTotalBookings.textContent = data.summary?.total_bookings || 0;
    }
    if (statTotalRooms) {
        statTotalRooms.textContent = data.summary?.total_rooms || 0;
    }
    if (statMostUsedRoom) {
        statMostUsedRoom.textContent = data.summary?.most_used_room?.room_name || '-';
    }
    if (statMostPopularSlot) {
        statMostPopularSlot.textContent = data.summary?.most_popular_slot?.time_slot || '-';
    }
}

// 渲染会议室统计
function renderRoomStats(data) {
    const tableBody = document.querySelector('#room-stats-table tbody');
    if (!tableBody) return;
    
    tableBody.innerHTML = '';
    
    const roomStats = data.room_stats || [];
    
    roomStats.forEach((room, index) => {
        const row = document.createElement('tr');
        row.innerHTML = `
            <td>${index + 1}</td>
            <td>${room.room_name}</td>
            <td>${room.capacity}人</td>
            <td>${room.total_bookings}</td>
            <td>${room.total_booked_hours}小时</td>
            <td>
                <div style="display: flex; align-items: center; gap: 8px;">
                    <div class="usage-bar" style="flex: 1; min-width: 60px;">
                        <div class="usage-bar-fill" style="width: ${Math.min(room.usage_rate, 100)}%;"></div>
                    </div>
                    <span>${room.usage_rate}%</span>
                </div>
            </td>
        `;
        tableBody.appendChild(row);
    });
}

// 渲染时段统计热力图
function renderTimeSlotStats(data) {
    const heatmap = document.getElementById('time-slot-heatmap');
    if (!heatmap) return;
    
    heatmap.innerHTML = '';
    
    const slotStats = data.time_slot_stats || [];
    const maxCount = Math.max(...slotStats.map(s => s.booking_count), 1);
    
    slotStats.forEach(slot => {
        const item = document.createElement('div');
        item.className = 'heatmap-item';
        
        let level = 0;
        if (slot.booking_count > 0) {
            const ratio = slot.booking_count / maxCount;
            if (ratio > 0.75) level = 4;
            else if (ratio > 0.5) level = 3;
            else if (ratio > 0.25) level = 2;
            else level = 1;
        }
        
        item.classList.add(`heatmap-level-${level}`);
        item.innerHTML = `
            <div class="heatmap-time">${slot.time_slot}</div>
            <div class="heatmap-count">${slot.booking_count}次</div>
        `;
        
        heatmap.appendChild(item);
    });
}

// 获取日期范围
function getDateRange(rangeType) {
    const today = new Date();
    let startDate, endDate;
    
    switch (rangeType) {
        case 'month':
            startDate = new Date(today.getFullYear(), today.getMonth(), 1);
            endDate = new Date(today.getFullYear(), today.getMonth() + 1, 0);
            break;
        case 'quarter':
            const quarterStartMonth = Math.floor(today.getMonth() / 3) * 3;
            startDate = new Date(today.getFullYear(), quarterStartMonth, 1);
            endDate = new Date(today.getFullYear(), quarterStartMonth + 3, 0);
            break;
        case 'year':
            startDate = new Date(today.getFullYear(), 0, 1);
            endDate = new Date(today.getFullYear(), 11, 31);
            break;
        case 'custom':
            if (statsStartDate && statsEndDate) {
                startDate = statsStartDate.value ? new Date(statsStartDate.value) : null;
                endDate = statsEndDate.value ? new Date(statsEndDate.value) : null;
            }
            break;
    }
    
    return {
        startDate: startDate ? formatDate(startDate) : null,
        endDate: endDate ? formatDate(endDate) : null
    };
}

// 格式化日期
function formatDate(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

// 显示提示消息
function showToast(message, type = 'success') {
    toast.textContent = message;
    toast.className = `toast ${type} active`;
    
    setTimeout(() => {
        toast.classList.remove('active');
    }, 3000);
}

// 切换视图
function switchView(tabName) {
    const views = document.querySelectorAll('.view');
    const tabs = document.querySelectorAll('.nav-tab');
    
    views.forEach(view => view.classList.remove('active'));
    tabs.forEach(tab => tab.classList.remove('active'));
    
    const targetView = document.getElementById(`${tabName}-view`);
    const targetTab = document.querySelector(`[data-tab="${tabName}"]`);
    
    if (targetView) targetView.classList.add('active');
    if (targetTab) targetTab.classList.add('active');
    
    if (tabName === 'stats') {
        loadStats();
    }
}

// 设置事件监听
function setupEventListeners() {
    bookingForm.addEventListener('submit', submitBooking);
    
    btnCancel.addEventListener('click', closeBookingModal);
    
    bookingModal.addEventListener('click', (e) => {
        if (e.target === bookingModal) {
            closeBookingModal();
        }
    });
    
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && bookingModal.classList.contains('active')) {
            closeBookingModal();
        }
    });
    
    if (btnRefresh) {
        btnRefresh.addEventListener('click', () => {
            const activeView = document.querySelector('.view.active');
            if (activeView && activeView.id === 'stats-view') {
                const rangeType = statsRange ? statsRange.value : 'month';
                const { startDate, endDate } = getDateRange(rangeType);
                loadStats(startDate, endDate);
            } else {
                loadData(true);
            }
        });
    }
    
    if (btnNotification) {
        btnNotification.addEventListener('click', () => {
            if (notificationsEnabled) {
                showToast('通知已开启', 'success');
            } else {
                requestNotificationPermission();
            }
        });
    }
    
    document.querySelectorAll('.nav-tab').forEach(tab => {
        tab.addEventListener('click', () => {
            const tabName = tab.dataset.tab;
            switchView(tabName);
        });
    });
    
    if (statsRange) {
        statsRange.addEventListener('change', () => {
            if (statsRange.value === 'custom') {
                if (customDateInputs) {
                    customDateInputs.classList.remove('hidden');
                }
            } else {
                if (customDateInputs) {
                    customDateInputs.classList.add('hidden');
                }
                const { startDate, endDate } = getDateRange(statsRange.value);
                loadStats(startDate, endDate);
            }
        });
    }
    
    if (btnLoadStats) {
        btnLoadStats.addEventListener('click', () => {
            const rangeType = statsRange ? statsRange.value : 'month';
            const { startDate, endDate } = getDateRange(rangeType);
            loadStats(startDate, endDate);
        });
    }
    
    if (recurringRadioNone && recurringRadioWeekly && recurringWeeksContainer) {
        recurringRadioNone.addEventListener('change', () => {
            if (recurringRadioNone.checked) {
                recurringWeeksContainer.classList.add('hidden');
            }
        });
        
        recurringRadioWeekly.addEventListener('change', () => {
            if (recurringRadioWeekly.checked) {
                recurringWeeksContainer.classList.remove('hidden');
                updateRecurringPreview();
            }
        });
    }
    
    if (recurringWeeksSelect) {
        recurringWeeksSelect.addEventListener('change', updateRecurringPreview);
    }
}
