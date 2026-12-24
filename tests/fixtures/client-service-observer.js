// Observe the real native Remote assembly and the installed client plugin.
{
  const state = { starts: 0, stops: 0 }
  window.__authRemoteServices = state
  let facade
  Object.defineProperty(window, '__ModuleLoader__', {
    configurable: true,
    get: () => facade,
    set(value) {
      facade = value
      let load = value.load
      const observed = new WeakSet()
      const delegate = function (row) {
        if (
          !observed.has(row.factory) &&
          ['dsh-auth-remote', '@deepseek-ai/dsh-api-remotes'].includes(row.id)
        ) {
          const original = row.factory
          const factory = (require) => {
            const exports = original(require)
            const wrapped = {
              ...exports,
              apply(ctx) {
                if (row.id === 'dsh-auth-remote') {
                  state.plugin = { ctx, inject: exports.inject }
                  state.starts++
                  ctx.effect(() => () => state.stops++)
                  return exports.apply(ctx)
                }
                state.native = ctx
                const remote = new Proxy(ctx.remote, {
                  get(target, key, receiver) {
                    if (key !== '$mount') return Reflect.get(target, key, receiver)
                    return async (contribution) => {
                      const dispose = await target.$mount(contribution)
                      if (contribution.package === '@deepseek-ai/dsh-api-settings-controller')
                        state.withdrawSettings = dispose
                      return dispose
                    }
                  },
                })
                return exports.apply(
                  new Proxy(ctx, {
                    get(target, key, receiver) {
                      return key === 'remote' ? remote : Reflect.get(target, key, receiver)
                    },
                  }),
                )
              },
            }
            return wrapped
          }
          observed.add(original)
          observed.add(factory)
          row = { ...row, factory }
        }
        return load.call(this, row)
      }
      Object.defineProperty(value, 'load', {
        configurable: true,
        get: () => delegate,
        set: (next) => {
          load = next
        },
      })
    },
  })
}
