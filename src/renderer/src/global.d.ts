import type { FileCanvasApi } from '../../shared/types'

declare global { interface Window { fileCanvas: FileCanvasApi } }
export {}
