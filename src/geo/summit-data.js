// Share one JSON import across the builder and its optional editors.
import pack from './m70.json' with { type: 'json' }
import support from './width-support.json' with { type: 'json' }
import { registry } from './releases.js'
export const summit = { ...pack, support: { ...support, roadDate: registry.roads.release } }
