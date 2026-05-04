from flask import Flask, render_template, request, jsonify
from flask_sqlalchemy import SQLAlchemy
from datetime import datetime, date, time, timedelta
from sqlalchemy import func
import uuid
import os

app = Flask(__name__)
app.config['SQLALCHEMY_DATABASE_URI'] = 'sqlite:///meeting_rooms.db'
app.config['SQLALCHEMY_TRACK_MODIFICATIONS'] = False
db = SQLAlchemy(app)


class MeetingRoom(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(100), nullable=False)
    capacity = db.Column(db.Integer, nullable=False, default=10)

    def to_dict(self):
        return {
            'id': self.id,
            'name': self.name,
            'capacity': self.capacity
        }


class Booking(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    room_id = db.Column(db.Integer, db.ForeignKey('meeting_room.id'), nullable=False)
    date = db.Column(db.Date, nullable=False)
    start_time = db.Column(db.Time, nullable=False)
    end_time = db.Column(db.Time, nullable=False)
    booker_name = db.Column(db.String(100), nullable=False)
    purpose = db.Column(db.String(200), nullable=True)
    created_at = db.Column(db.DateTime, default=datetime.utcnow)
    recurring_id = db.Column(db.String(36), nullable=True)
    recurring_pattern = db.Column(db.String(50), nullable=True)

    def to_dict(self):
        return {
            'id': self.id,
            'room_id': self.room_id,
            'date': self.date.isoformat(),
            'start_time': self.start_time.isoformat(),
            'end_time': self.end_time.isoformat(),
            'booker_name': self.booker_name,
            'purpose': self.purpose,
            'recurring_id': self.recurring_id,
            'recurring_pattern': self.recurring_pattern
        }


def init_db():
    with app.app_context():
        db.create_all()
        if MeetingRoom.query.count() == 0:
            rooms = [
                MeetingRoom(name='大会议室A', capacity=20),
                MeetingRoom(name='中会议室B', capacity=12),
                MeetingRoom(name='小会议室C', capacity=6),
                MeetingRoom(name='VIP会议室D', capacity=8),
            ]
            db.session.add_all(rooms)
            db.session.commit()
            print('数据库初始化完成，已添加4个默认会议室')


@app.route('/')
def index():
    return render_template('index.html')


@app.route('/api/rooms', methods=['GET'])
def get_rooms():
    rooms = MeetingRoom.query.order_by(MeetingRoom.id).all()
    return jsonify([room.to_dict() for room in rooms])


@app.route('/api/bookings', methods=['GET'])
def get_bookings():
    date_str = request.args.get('date', date.today().isoformat())
    try:
        target_date = datetime.fromisoformat(date_str).date()
    except ValueError:
        return jsonify({'error': '无效的日期格式'}), 400

    bookings = Booking.query.filter_by(date=target_date).all()
    return jsonify([booking.to_dict() for booking in bookings])


def check_booking_conflict(room_id, check_date, start_time, end_time, exclude_booking_id=None):
    """检查指定日期和时段是否有冲突"""
    query = Booking.query.filter_by(room_id=room_id, date=check_date)
    if exclude_booking_id:
        query = query.filter(Booking.id != exclude_booking_id)
    existing_bookings = query.all()

    for booking in existing_bookings:
        b_start = booking.start_time
        b_end = booking.end_time
        
        if not (end_time <= b_start or start_time >= b_end):
            return {
                'conflict': True,
                'date': check_date.isoformat(),
                'start_time': b_start.strftime('%H:%M'),
                'end_time': b_end.strftime('%H:%M'),
                'booker_name': booking.booker_name
            }
    return {'conflict': False}


@app.route('/api/book', methods=['POST'])
def book_room():
    data = request.json
    required_fields = ['room_id', 'date', 'start_time', 'end_time', 'booker_name']
    
    for field in required_fields:
        if field not in data:
            return jsonify({'error': f'缺少必填字段: {field}'}), 400

    try:
        booking_date = datetime.fromisoformat(data['date']).date()
        start_time = datetime.strptime(data['start_time'], '%H:%M').time()
        end_time = datetime.strptime(data['end_time'], '%H:%M').time()
    except ValueError as e:
        return jsonify({'error': f'日期时间格式错误: {e}'}), 400

    if start_time >= end_time:
        return jsonify({'error': '开始时间必须早于结束时间'}), 400

    if start_time < time(8, 0) or end_time > time(20, 0):
        return jsonify({'error': '预订时间必须在8:00-20:00之间'}), 400

    if start_time.minute not in [0, 30] or end_time.minute not in [0, 30]:
        return jsonify({'error': '时间只能以整点或半点开始/结束'}), 400

    # 处理重复预订
    is_recurring = data.get('is_recurring', False)
    recurring_weeks = min(int(data.get('recurring_weeks', 1)), 4)
    
    # 生成需要预订的日期列表
    booking_dates = [booking_date]
    
    if is_recurring and recurring_weeks > 1:
        for week in range(1, recurring_weeks):
            next_date = booking_date + timedelta(weeks=week)
            booking_dates.append(next_date)
    
    # 检查所有日期是否有冲突
    for check_date in booking_dates:
        conflict = check_booking_conflict(
            data['room_id'], 
            check_date, 
            start_time, 
            end_time
        )
        if conflict['conflict']:
            return jsonify({
                'error': f"日期 {conflict['date']} 时段已被预订",
                'conflict': {
                    'date': conflict['date'],
                    'start_time': conflict['start_time'],
                    'end_time': conflict['end_time'],
                    'booker_name': conflict['booker_name']
                }
            }), 409
    
    # 创建预订记录
    recurring_id = None
    recurring_pattern = None
    
    if is_recurring and recurring_weeks > 1:
        recurring_id = str(uuid.uuid4())
        day_of_week = booking_date.weekday()
        recurring_pattern = f'weekly_{day_of_week}_{recurring_weeks}weeks'
    
    created_bookings = []
    
    for book_date in booking_dates:
        new_booking = Booking(
            room_id=data['room_id'],
            date=book_date,
            start_time=start_time,
            end_time=end_time,
            booker_name=data['booker_name'],
            purpose=data.get('purpose', ''),
            recurring_id=recurring_id,
            recurring_pattern=recurring_pattern
        )
        db.session.add(new_booking)
        created_bookings.append(new_booking)
    
    db.session.commit()

    return jsonify({
        'message': f'预订成功，共创建 {len(created_bookings)} 个预订',
        'bookings': [booking.to_dict() for booking in created_bookings],
        'is_recurring': is_recurring,
        'recurring_weeks': recurring_weeks
    }), 201


@app.route('/api/book/<int:booking_id>', methods=['DELETE'])
def cancel_booking(booking_id):
    data = request.json or {}
    cancel_all_recurring = data.get('cancel_all_recurring', False)
    
    booking = Booking.query.get(booking_id)
    if not booking:
        return jsonify({'error': '预订记录不存在'}), 404
    
    cancelled_count = 0
    
    if cancel_all_recurring and booking.recurring_id:
        # 取消所有重复预订
        recurring_bookings = Booking.query.filter_by(
            recurring_id=booking.recurring_id
        ).all()
        for b in recurring_bookings:
            db.session.delete(b)
            cancelled_count += 1
    else:
        # 只取消单个预订
        db.session.delete(booking)
        cancelled_count = 1
    
    db.session.commit()
    
    return jsonify({
        'message': f'取消成功，共取消 {cancelled_count} 个预订',
        'cancelled_count': cancelled_count
    })


@app.route('/api/book/recurring/<string:recurring_id>', methods=['GET'])
def get_recurring_bookings(recurring_id):
    """获取一组重复预订的所有预订记录"""
    bookings = Booking.query.filter_by(
        recurring_id=recurring_id
    ).order_by(Booking.date).all()
    
    if not bookings:
        return jsonify({'error': '未找到重复预订记录'}), 404
    
    return jsonify([booking.to_dict() for booking in bookings])


@app.route('/api/stats/rooms', methods=['GET'])
def get_room_stats():
    """获取会议室使用率统计"""
    start_date_str = request.args.get('start_date')
    end_date_str = request.args.get('end_date')
    
    try:
        if start_date_str and end_date_str:
            start_date = datetime.fromisoformat(start_date_str).date()
            end_date = datetime.fromisoformat(end_date_str).date()
        else:
            # 默认统计本月
            today = date.today()
            start_date = date(today.year, today.month, 1)
            if today.month == 12:
                end_date = date(today.year + 1, 1, 1) - timedelta(days=1)
            else:
                end_date = date(today.year, today.month + 1, 1) - timedelta(days=1)
    except ValueError as e:
        return jsonify({'error': f'日期格式错误: {e}'}), 400
    
    rooms = MeetingRoom.query.order_by(MeetingRoom.id).all()
    
    # 统计工作总天数
    total_days = (end_date - start_date).days + 1
    work_days = 0
    for i in range(total_days):
        d = start_date + timedelta(days=i)
        if d.weekday() < 5:  # 周一到周五
            work_days += 1
    
    if work_days == 0:
        work_days = 1
    
    room_stats = []
    
    for room in rooms:
        # 获取该会议室在时间段内的所有预订
        bookings = Booking.query.filter(
            Booking.room_id == room.id,
            Booking.date >= start_date,
            Booking.date <= end_date
        ).all()
        
        # 计算总预订时长（分钟）
        total_booked_minutes = 0
        for booking in bookings:
            start_dt = datetime.combine(date.today(), booking.start_time)
            end_dt = datetime.combine(date.today(), booking.end_time)
            duration = (end_dt - start_dt).total_seconds() / 60
            total_booked_minutes += duration
        
        # 计算理论最大可用时长（工作日每天12小时 = 720分钟）
        max_available_minutes = work_days * 12 * 60
        
        # 计算使用率
        usage_rate = (total_booked_minutes / max_available_minutes * 100) if max_available_minutes > 0 else 0
        
        room_stats.append({
            'room_id': room.id,
            'room_name': room.name,
            'capacity': room.capacity,
            'total_bookings': len(bookings),
            'total_booked_minutes': int(total_booked_minutes),
            'total_booked_hours': round(total_booked_minutes / 60, 1),
            'usage_rate': round(usage_rate, 1),
            'work_days_analyzed': work_days
        })
    
    # 按使用率排序
    room_stats.sort(key=lambda x: x['usage_rate'], reverse=True)
    
    return jsonify({
        'start_date': start_date.isoformat(),
        'end_date': end_date.isoformat(),
        'room_stats': room_stats,
        'most_used_room': room_stats[0] if room_stats else None
    })


@app.route('/api/stats/time-slots', methods=['GET'])
def get_time_slot_stats():
    """获取时段热度统计"""
    start_date_str = request.args.get('start_date')
    end_date_str = request.args.get('end_date')
    
    try:
        if start_date_str and end_date_str:
            start_date = datetime.fromisoformat(start_date_str).date()
            end_date = datetime.fromisoformat(end_date_str).date()
        else:
            # 默认统计本月
            today = date.today()
            start_date = date(today.year, today.month, 1)
            if today.month == 12:
                end_date = date(today.year + 1, 1, 1) - timedelta(days=1)
            else:
                end_date = date(today.year, today.month + 1, 1) - timedelta(days=1)
    except ValueError as e:
        return jsonify({'error': f'日期格式错误: {e}'}), 400
    
    # 初始化时段统计（8:00-20:00，每30分钟一个时段）
    time_slots = {}
    for hour in range(8, 20):
        for minute in [0, 30]:
            slot_key = f"{hour:02d}:{minute:02d}"
            time_slots[slot_key] = {
                'time_slot': slot_key,
                'booking_count': 0,
                'weekday_count': 0,  # 周一到周五
                'weekend_count': 0   # 周末
            }
    
    # 获取时间段内的所有预订
    bookings = Booking.query.filter(
        Booking.date >= start_date,
        Booking.date <= end_date
    ).all()
    
    for booking in bookings:
        # 计算预订覆盖的所有30分钟时段
        start_hour = booking.start_time.hour
        start_min = booking.start_time.minute
        end_hour = booking.end_time.hour
        end_min = booking.end_time.minute
        
        # 转换为30分钟时段索引
        start_slot_idx = (start_hour - 8) * 2 + (1 if start_min >= 30 else 0)
        end_slot_idx = (end_hour - 8) * 2 + (1 if end_min > 30 else 0)
        
        # 判断是工作日还是周末
        is_weekend = booking.date.weekday() >= 5
        
        for idx in range(start_slot_idx, end_slot_idx):
            hour = 8 + idx // 2
            minute = (idx % 2) * 30
            slot_key = f"{hour:02d}:{minute:02d}"
            
            if slot_key in time_slots:
                time_slots[slot_key]['booking_count'] += 1
                if is_weekend:
                    time_slots[slot_key]['weekend_count'] += 1
                else:
                    time_slots[slot_key]['weekday_count'] += 1
    
    # 转换为列表并排序
    slot_stats = list(time_slots.values())
    slot_stats.sort(key=lambda x: x['booking_count'], reverse=True)
    
    # 找出最热门的时段
    most_popular = slot_stats[0] if slot_stats and slot_stats[0]['booking_count'] > 0 else None
    
    return jsonify({
        'start_date': start_date.isoformat(),
        'end_date': end_date.isoformat(),
        'time_slot_stats': slot_stats,
        'most_popular_slot': most_popular,
        'total_bookings_analyzed': len(bookings)
    })


@app.route('/api/stats/summary', methods=['GET'])
def get_stats_summary():
    """获取综合统计摘要"""
    start_date_str = request.args.get('start_date')
    end_date_str = request.args.get('end_date')
    
    try:
        if start_date_str and end_date_str:
            start_date = datetime.fromisoformat(start_date_str).date()
            end_date = datetime.fromisoformat(end_date_str).date()
        else:
            # 默认统计本月
            today = date.today()
            start_date = date(today.year, today.month, 1)
            if today.month == 12:
                end_date = date(today.year + 1, 1, 1) - timedelta(days=1)
            else:
                end_date = date(today.year, today.month + 1, 1) - timedelta(days=1)
    except ValueError as e:
        return jsonify({'error': f'日期格式错误: {e}'}), 400
    
    # 获取总预订数
    total_bookings = Booking.query.filter(
        Booking.date >= start_date,
        Booking.date <= end_date
    ).count()
    
    # 获取会议室数量
    total_rooms = MeetingRoom.query.count()
    
    # 获取统计数据
    from flask import json
    
    # 调用内部函数获取会议室统计
    rooms = MeetingRoom.query.order_by(MeetingRoom.id).all()
    room_stats = []
    for room in rooms:
        bookings = Booking.query.filter(
            Booking.room_id == room.id,
            Booking.date >= start_date,
            Booking.date <= end_date
        ).all()
        total_booked_minutes = 0
        for booking in bookings:
            start_dt = datetime.combine(date.today(), booking.start_time)
            end_dt = datetime.combine(date.today(), booking.end_time)
            duration = (end_dt - start_dt).total_seconds() / 60
            total_booked_minutes += duration
        room_stats.append({
            'room_name': room.name,
            'booking_count': len(bookings),
            'booked_minutes': total_booked_minutes
        })
    
    # 按预订数排序
    room_stats.sort(key=lambda x: x['booking_count'], reverse=True)
    
    # 获取时段统计
    time_slot_counts = {}
    bookings = Booking.query.filter(
        Booking.date >= start_date,
        Booking.date <= end_date
    ).all()
    
    for booking in bookings:
        start_hour = booking.start_time.hour
        start_min = booking.start_time.minute
        end_hour = booking.end_time.hour
        end_min = booking.end_time.minute
        
        start_slot_idx = (start_hour - 8) * 2 + (1 if start_min >= 30 else 0)
        end_slot_idx = (end_hour - 8) * 2 + (1 if end_min > 30 else 0)
        
        for idx in range(start_slot_idx, end_slot_idx):
            hour = 8 + idx // 2
            minute = (idx % 2) * 30
            slot_key = f"{hour:02d}:{minute:02d}"
            time_slot_counts[slot_key] = time_slot_counts.get(slot_key, 0) + 1
    
    # 找出最热门时段
    most_popular_slot = None
    if time_slot_counts:
        max_count = max(time_slot_counts.values())
        for slot, count in time_slot_counts.items():
            if count == max_count:
                most_popular_slot = {'time_slot': slot, 'count': count}
                break
    
    return jsonify({
        'start_date': start_date.isoformat(),
        'end_date': end_date.isoformat(),
        'summary': {
            'total_bookings': total_bookings,
            'total_rooms': total_rooms,
            'most_used_room': room_stats[0] if room_stats else None,
            'most_popular_slot': most_popular_slot
        },
        'room_ranking': room_stats
    })


if __name__ == '__main__':
    init_db()
    app.run(debug=True, host='0.0.0.0', port=5000)
