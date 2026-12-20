/**
 * Deterministic large-workspace fixture for performance and UX regression checks.
 *
 * This module is test-only. It never writes into the application's demo generator
 * or a user's data directory. Every name, phone number and identifier is synthetic.
 */

export const FIXTURE_SEED = 20261020
export const DEFAULT_STUDENT_COUNT = 300
export const DEFAULT_CLASS_COUNT = 8
export const FIXTURE_NOW = '2026-10-20T10:00:00+08:00'

const SUBJECTS = ['高等数学', '大学英语', '程序设计', '大学物理', '数据结构', '体育']
const TERM = '2026-2027学年第一学期'
const ATTENDANCE_TYPES = ['出勤', '出勤', '出勤', '迟到', '请假', '缺勤']
const TASK_TITLES = ['联系家长', '整理谈话记录', '核对考勤', '学业帮扶跟进', '宿舍走访']
const TALK_TOPICS = ['学业情况', '日常生活']

function mulberry32(seed) {
  let a = seed >>> 0
  return function random() {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function pad(n, width = 3) {
  return String(n).padStart(width, '0')
}

function addDays(isoDate, offset) {
  const [y, m, d] = isoDate.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d + offset))
  return [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, '0'),
    String(date.getUTCDate()).padStart(2, '0')
  ].join('-')
}

function intBetween(rand, min, max) {
  return Math.floor(rand() * (max - min + 1)) + min
}

/**
 * Build a deterministic collection snapshot matching the backup/store shape.
 *
 * @param {{studentCount?:number, classCount?:number, seed?:number}} [options]
 */
export function buildLargeWorkspace(options = {}) {
  const studentCount = Number(options.studentCount) || DEFAULT_STUDENT_COUNT
  const classCount = Number(options.classCount) || DEFAULT_CLASS_COUNT
  const seed = Number(options.seed) || FIXTURE_SEED
  const rand = mulberry32(seed)
  const baseDate = FIXTURE_NOW.slice(0, 10)

  const classNames = Array.from({ length: classCount }, (_, i) => `示例${i + 1}班`)
  const students = []
  const attendance = []
  const scores = []
  const talks = []
  const tasks = []
  const focus = []
  const psych = []
  const warnhelp = []
  const logs = []
  const courses = SUBJECTS.map((name, i) => ({
    id: `fixture-course-${i + 1}`,
    name,
    code: `FIX-${i + 1}`,
    term: TERM,
    classNames: [...classNames],
    credit: 2 + (i % 3),
    assessmentMethod: '闭卷考试',
    gradeMode: 'total',
    usualWeight: '',
    finalWeight: '',
    fullScore: 100,
    status: 'active',
    source: 'fixture'
  }))
  const courseByName = new Map(courses.map(c => [c.name, c]))

  for (let i = 0; i < studentCount; i++) {
    const index = i + 1
    const className = classNames[i % classCount]
    const gender = i % 2 === 0 ? '男' : '女'
    const name = `测试学生${pad(index)}`
    const studentId = `fixture-student-${pad(index)}`
    const studentNo = `F2026${pad(index, 4)}`

    students.push({
      id: studentId,
      studentNo,
      name,
      gender,
      class: className,
      major: '示例专业',
      department: '示例学院',
      grade: '2026',
      phone: `1380000${pad(index, 4)}`,
      email: `student${pad(index)}@example.invalid`,
      status: index % 37 === 0 ? '休学' : '在读',
      politicalStatus: index % 3 === 0 ? '共青团员' : '群众',
      dormBuilding: `${(i % 6) + 1}号楼`,
      dormRoom: `${100 + Math.floor(i / 4)}`,
      hometown: '示例省示例市',
      homeAddr: '示例省示例市示例路1号',
      parentName: `测试家长${pad(index)}`,
      parentPhone: `1390000${pad(index, 4)}`,
      notes: index % 11 === 0 ? '测试夹具：需关注' : '',
      source: 'fixture',
      createdAt: '2026-09-01'
    })

    for (let d = 0; d < 10; d++) {
      const type = ATTENDANCE_TYPES[(i + d) % ATTENDANCE_TYPES.length]
      attendance.push({
        id: `fixture-att-${pad(index)}-${pad(d + 1, 2)}`,
        studentId,
        studentName: name,
        className,
        type,
        startDate: addDays(baseDate, -d),
        endDate: addDays(baseDate, -d),
        notes: type === '请假' ? '测试夹具请假' : '',
        createdAt: '2026-09-01',
        source: 'fixture'
      })
    }

    for (let s = 0; s < SUBJECTS.length; s++) {
      const score = intBetween(rand, 42, 99)
      scores.push({
        id: `fixture-score-${pad(index)}-${s + 1}`,
        studentId,
        studentName: name,
        studentNo,
        className,
        subject: SUBJECTS[s],
        score,
        fullScore: 100,
        credit: 2 + (s % 3),
        courseId: courseByName.get(SUBJECTS[s]).id,
        examName: `${TERM}期中`,
        term: TERM,
        date: '2026-10-15',
        createdAt: '2026-10-15',
        source: 'fixture'
      })
    }

    for (let t = 0; t < 2; t++) {
      talks.push({
        id: `fixture-talk-${pad(index)}-${t + 1}`,
        studentId,
        studentName: name,
        className,
        date: addDays(baseDate, -(i % 30) - t * 7),
        topic: TALK_TOPICS[t],
        content: `第 ${index} 名学生的第 ${t + 1} 次测试谈话记录。`,
        assessment: i % 9 === 0 ? '近期压力较大，需要持续关注' : '状态平稳',
        measures: '按计划跟进',
        followUpDate: addDays(baseDate, 7 + t * 7),
        createdAt: '2026-09-01',
        source: 'fixture'
      })
    }

    for (let t = 0; t < 2; t++) {
      tasks.push({
        id: `fixture-task-${pad(index)}-${t + 1}`,
        title: `${TASK_TITLES[(i + t) % TASK_TITLES.length]} · ${name}`,
        dueDate: addDays(baseDate, (i % 7) - 3 + t * 2),
        status: (i + t) % 5 === 0 ? 'done' : 'todo',
        prio: (i + t) % 4 === 0 ? 'P0' : (i + t) % 2 === 0 ? 'P1' : 'P2',
        studentId,
        studentName: name,
        createdAt: '2026-09-01',
        source: 'fixture'
      })
    }

    psych.push({
      id: `fixture-psych-${pad(index)}`,
      studentId,
      studentName: name,
      className,
      date: addDays(baseDate, -(i % 20)),
      level: i % 13 === 0 ? 'L1' : i % 5 === 0 ? 'L2' : 'L3',
      category: i % 7 === 0 ? '心理' : '学业',
      content: '测试心理摸排记录',
      createdAt: '2026-09-01',
      source: 'fixture'
    })

    if (i < 150) {
      focus.push({
        id: `fixture-focus-${pad(index)}`,
        studentId,
        studentName: name,
        className,
        level: i % 10 === 0 ? 'L1' : 'L2',
        category: i % 2 === 0 ? '学业' : '心理',
        reason: '测试重点关注记录',
        createdAt: '2026-09-01',
        source: 'fixture'
      })
    } else {
      warnhelp.push({
        id: `fixture-warn-${pad(index)}`,
        studentId,
        studentName: name,
        className,
        type: i % 2 === 0 ? '学业预警' : '缺勤预警',
        status: '预警中',
        date: addDays(baseDate, -(i % 20)),
        note: '测试预警记录',
        createdAt: '2026-09-01',
        source: 'fixture'
      })
    }
  }

  for (let i = 0; i < 800; i++) {
    const student = students[i % students.length]
    logs.push({
      id: `fixture-log-${pad(i + 1)}`,
      timestamp: addDays(baseDate, -(i % 60)) + 'T09:00:00+08:00',
      actor: '测试用户',
      module: i % 2 === 0 ? '学生档案' : '谈话记录',
      action: i % 4 === 0 ? '编辑' : '添加',
      target: student.name,
      detail: `夹具日志 ${i + 1}`,
      source: 'fixture'
    })
  }

  return {
    version: '1.0.0',
    schemaVersion: 8,
    exportedAt: FIXTURE_NOW,
    _savedAt: Date.parse(FIXTURE_NOW),
    students,
    attendance,
    dorm: [],
    leave: [],
    pcontact: [],
    stay: [],
    discipline: [],
    warnhelp,
    courses,
    scores,
    zongce: [],
    timetable: [],
    finance: [],
    honor: [],
    comp: [],
    comp_awards: [],
    comp_works: [],
    party: [],
    org: [],
    focus,
    psych,
    meeting: [],
    safety: [],
    alumni: [],
    tasks,
    taskCollections: [],
    taskSubmissions: [],
    announcements: [],
    applications: [],
    applicationSteps: [],
    talks,
    node: [],
    graduate: [],
    policy: [],
    feedSources: [],
    feedItems: [],
    logs,
    conversations: [],
    drafts: [],
    workSummaries: [],
    attachments: [],
    reviewRounds: [],
    partyMeetings: [],
    majorScores: [],
    majorZongce: [],
    materials: [],
    zongcePeriods: [],
    zongceConfigs: [],
    zongceDeclarations: [],
    cryptoVault: {},
    settings: {
      userName: '测试辅导员',
      grade: '2026',
      currentTerm: '2026-2027学年第一学期',
      logsRetentionDays: 180,
      theme: 'light'
    },
    custom: {},
    seatPlan: { rows: 3, cols: 4, assignments: [] },
    syncState: { schemaVersion: 1, changes: [], outbox: [], batches: [] },
    photos: {}
  }
}

/** Counts used by tests and benchmark reports. */
export function fixtureStats(data) {
  const count = (key) => Array.isArray(data?.[key]) ? data[key].length : 0
  return {
    students: count('students'),
    classes: new Set((data?.students || []).map(s => s.class).filter(Boolean)).size,
    attendance: count('attendance'),
    scores: count('scores'),
    courses: count('courses'),
    talks: count('talks'),
    tasks: count('tasks'),
    focus: count('focus'),
    psych: count('psych'),
    warnhelp: count('warnhelp'),
    logs: count('logs'),
    records: [
      'attendance', 'scores', 'talks', 'tasks', 'focus', 'psych', 'warnhelp', 'logs'
    ].reduce((sum, key) => sum + count(key), 0)
  }
}
