// Entry of the bundle. The module-level providers register first; each screen below is opened by the host by name.
import './module-providers'
import { registerSurface } from 'nitro-ui-brownfield'
import { EditorScreen } from './screens/EditorScreen'
import { OrdersScreen, type OrdersScreenProps } from './screens/OrdersScreen'
import { PlainScreen } from './screens/PlainScreen'
import { ShopScreen, type ShopScreenProps } from './screens/ShopScreen'

// `registerSurface` is the base's API for naming a screen the host can open.
registerSurface<OrdersScreenProps>('OrdersScreen', OrdersScreen)
registerSurface<ShopScreenProps>('ShopScreen', ShopScreen)
registerSurface('EditorScreen', EditorScreen)
registerSurface('PlainScreen', PlainScreen)
