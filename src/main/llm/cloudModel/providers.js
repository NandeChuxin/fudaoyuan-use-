/* ==================================================
 * 辅导员工作平台 edu-workbench
 * Copyright © 2026 石家庄铁道大学 机械工程学院 孔德尚
 * 版权所有 · All rights reserved
 * ================================================== */
// @ts-check —— 这个文件参与 `npm run typecheck`（见 tsconfig.json 的说明）

/**
 * 云模型 Provider 白名单（云模型 · 阶段 A）。
 *
 * 这是「本应用认识哪些官方 OpenAI 兼容云模型 Provider」的**唯一**定义源：
 * id、显示名、默认 OpenAI 兼容 baseURL、官方获取 Key 的说明入口、以及模型名
 * 占位文本。endpoint / 模型名 / API Key 均可由用户在设置里填写，这里**不内置
 * 任何 API Key**，也不伪造任何免费模型名。
 *
 * 铁律：
 *   · 只走官方 OpenAI Chat Completions 兼容协议（POST {baseURL}/chat/completions）；
 *   · 不抓取 / 抓包网页版聊天界面，不访问 web 聊天页；
 *   · 官方免费额度 / 模型政策会变，这里只登记「什么 Provider、默认网关在哪」，
 *     不假设任何额度永久免费。
 */

/** @type {Array<{
 *   id: string,
 *   name: string,
 *   defaultBaseUrl: string,
 *   helpUrl: string,
 *   modelPlaceholder: string,
 *   modelsHint: string
 * }>} */
const PROVIDERS = [
  {
    id: 'deepseek',
    name: 'DeepSeek 开放平台',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    helpUrl: 'https://platform.deepseek.com/api_keys',
    modelPlaceholder: 'deepseek-chat',
    modelsHint: '官方模型名如 deepseek-chat、deepseek-reasoner（以开放平台文档为准）'
  },
  {
    id: 'qwen',
    name: '通义千问（DashScope 兼容模式）',
    defaultBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    helpUrl: 'https://help.aliyun.com/zh/model-studio/',
    modelPlaceholder: 'qwen-plus',
    modelsHint: '官方模型名如 qwen-plus、qwen-turbo（以 DashScope 文档为准）'
  },
  {
    // 任意 OpenAI 兼容端点（含本机 Ollama / vLLM）。baseUrl 与 model 都由用户填，
    // 不内置任何 Key 与模型名；帮助链接指向说明「什么是 OpenAI 兼容接口」的通用页。
    id: 'custom',
    name: '自定义 OpenAI 兼容端点',
    defaultBaseUrl: 'https://',
    helpUrl: 'https://platform.deepseek.com/api_keys',
    modelPlaceholder: '如 gpt-4o-mini / qwen2.5 / 本机模型名',
    modelsHint: '填兼容端点返回的模型名（本机 Ollama/vLLM 等 OpenAI 兼容服务也适用）'
  }
]

/** @param {string} id */
function getProvider(id) {
  return PROVIDERS.find((p) => p.id === String(id || '')) || null
}

/** @param {string} id */
function isKnownProvider(id) {
  return !!getProvider(id)
}

module.exports = { PROVIDERS, getProvider, isKnownProvider }
