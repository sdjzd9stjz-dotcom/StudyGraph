export { NODE_TYPES, NODE_BATCH, isNodeType } from './node-types.ts'
export type { NodeType } from './node-types.ts'

export { EDGE_KINDS, isEdgeKind } from './edges.ts'
export type { EdgeKind } from './edges.ts'

export { PORT_TYPES, NODE_PORTS, validateConnection, defaultPortName } from './ports.ts'
export type {
  PortType,
  PortSpec,
  NodePorts,
  ConnectionCheck,
  ConnectionErrorCode,
  ConnectionInput,
} from './ports.ts'

export * from './thresholds.ts'

export { REQUIRED_CAPABILITY, TASK_TYPE_KEYS, TASK_LABELS, isTaskType } from './task-capabilities.ts'
export { GROUP_LINK_TARGETS, GROUP_LINK_HINT, canLinkGroupTo } from './group-links.ts'
export type { GroupLinkTarget } from './group-links.ts'

export { canonicalJson, computeFingerprint, promptVersionOf } from './fingerprint.ts'
export type { FingerprintInput } from './fingerprint.ts'

export * from './artifacts/index.ts'

// 卡片尺寸估算：SgNode 渲染、前端整理、服务端/AI 整理三处共用
export { NODE_WIDTHS, NODE_OUTPUT_MAX_HEIGHT, NODE_OUTPUT_MIN_HEIGHT, estimateCardSize } from './card-size.ts'
