import { ref } from 'vue'

/**
 * 业务集合 refs（T2-B5 第一刀）。
 * appStore 解构使用；持久化/快照/备份仍按原集合名工作。
 */
export function createRecordSlices() {
  return {
    students: ref([]),
    attendance: ref([]),
    dorm: ref([]),
    leave: ref([]),
    pcontact: ref([]),
    stay: ref([]),
    discipline: ref([]),
    warnhelp: ref([]),
    courses: ref([]),
    scores: ref([]),
    zongce: ref([]),
    timetable: ref([]),
    finance: ref([]),
    honor: ref([]),
    comp: ref([]),
    compAwards: ref([]),
    compWorks: ref([]),
    party: ref([]),
    org: ref([]),
    focus: ref([]),
    psych: ref([]),
    meeting: ref([]),
    safety: ref([]),
    tasks: ref([]),
    taskCollections: ref([]),
    taskSubmissions: ref([]),
    announcements: ref([]),
    applications: ref([]),
    applicationSteps: ref([]),
    talks: ref([]),
    node: ref([]),
    graduate: ref([]),
    alumni: ref([]),
    policy: ref([]),
    feedSources: ref([]),
    feedItems: ref([]),
    workSummaries: ref([]),
    majorScores: ref([]),
    majorZongce: ref([]),
    attachments: ref([]),
    reviewRounds: ref([]),
    partyMeetings: ref([]),
    materials: ref([]),
    // 综测：申报周期 / 配置（M/N、规则版本）/ 学生申报项 / 复核与核定
    zongcePeriods: ref([]),
    zongceConfigs: ref([]),
    zongceDeclarations: ref([])
  }
}
