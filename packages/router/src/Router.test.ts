import Router from './Router.ts'
import { deindent, shuffle } from '@ditojs/utils'
import http from 'http'

describe('Router', () => {
  const handler = () => {}

  let router: Router
  beforeEach(() => {
    router = new Router()
  })

  let result: ReturnType<Router['find']>
  describe('API', () => {
    describe.each([
      'get', 'put', 'post', 'delete', 'head', 'patch', 'options', 'trace',
      'connect'
    ] as const)(
      'supports %s() short-cut',
      method => {
        it('reports correct allowed methods', () => {
          router[method]('/', () => {})
          expect(router.getAllowedMethods()).toStrictEqual(
            method === 'get' ? ['GET', 'HEAD'] : [method.toUpperCase()]
          )
        })
      }
    )

    it('supports all() short-cut', () => {
      router.all('/', () => {})
      expect(router.getAllowedMethods()).toEqual(http.METHODS)
    })

    it('returns allowed methods', () => {
      router.add('GET', '/', () => {})
      expect(router.getAllowedMethods()).toStrictEqual(['GET', 'HEAD'])
      expect(router.getAllowedMethods('/')).toStrictEqual(['GET', 'HEAD'])
    })

    it('does not count routes without handlers for allowed methods', () => {
      router.add('GET', '/')
      expect(router.getAllowedMethods('/')).toStrictEqual([])
    })

    it('allows excluding methods when getting allowed methods', () => {
      router.add('GET', '/', () => {})
      router.add('POST', '/', () => {})
      expect(router.getAllowedMethods('/', 'GET')).toStrictEqual(['POST'])
      expect(router.getAllowedMethods('/', 'HEAD')).toStrictEqual([
        'GET',
        'POST'
      ])
    })

    it('normalizes paths', () => {
      expect(router.normalizePath('/')).toBe('/')
      expect(router.normalizePath('/no-trailing/')).toBe('/no-trailing')
      expect(router.normalizePath('/no/trailing/')).toBe('/no/trailing')
      expect(router.normalizePath('/some/trailing//')).toBe('/some/trailing/')
      expect(router.normalizePath('/some/trailing///')).toBe('/some/trailing//')
      expect(router.normalizePath('wacky-path')).toBe('/wacky-path')
      expect(router.normalizePath('//like-whatever')).toBe('//like-whatever')
    })
  })

  it('supports prefix for path normalization', () => {
    router = new Router({ prefix: '/bla' })
    expect(router.normalizePath('/')).toBe('/bla/')
    expect(router.normalizePath('/no-trailing/')).toBe('/bla/no-trailing')
    expect(router.normalizePath('wacky-path')).toBe('/bla/wacky-path')
    expect(router.normalizePath('//like-whatever')).toBe('/bla//like-whatever')
  })

  it('removes trailing slashes from prefixes', () => {
    router = new Router({ prefix: '/bla/' })
    router.add('GET', '/users', handler)
    expect(router.find('GET', 'users').handler).toBe(handler)
    expect(router.normalizePath('/users/')).toBe('/bla/users')
    router = new Router({ prefix: '/bla/', strict: true })
    expect(router.normalizePath('/users/')).toBe('/bla//users/')
  })

  it('normalizes the paths of allowed methods like find()', () => {
    router = new Router({ prefix: '/api' })
    router.add('GET', '/users/:id', handler)
    router.add('PUT', '/users/:id', handler)
    expect(router.getAllowedMethods('/users/1')).toStrictEqual([
      'GET',
      'PUT',
      'HEAD'
    ])
    expect(router.getAllowedMethods('users/1/')).toStrictEqual([
      'GET',
      'PUT',
      'HEAD'
    ])
    result = router.find('OPTIONS', '/users/1/')
    expect(result.status).toBe(200)
    expect(result.allowed).toStrictEqual(['GET', 'PUT', 'HEAD'])
  })

  it('does not normalize paths in strict mode', () => {
    router = new Router({ strict: true })
    expect(router.normalizePath('/')).toBe('/')
    expect(router.normalizePath('/trailing/')).toBe('/trailing/')
    expect(router.normalizePath('/more/trailing//')).toBe('/more/trailing//')
    expect(router.normalizePath('/more/trailing///')).toBe('/more/trailing///')
    expect(router.normalizePath('wacky-path')).toBe('wacky-path')
    expect(router.normalizePath('//like-whatever')).toBe('//like-whatever')
  })

  it('returns empty string with no routes', () => {
    expect(router.toString()).toStrictEqual('')
  })

  it('handles static routes', () => {
    const getHandler = () => {}
    const putHandler = () => {}
    router.add('GET', '/folders/files/bolt.gif', getHandler)
    router.add('PUT', '/folders/files/bolt.gif', putHandler)

    expect(router.toString()).toBe(
      deindent`
        / children=1
        └── folders/files/bolt.gif getHandler() children=0
      `.trim()
    )

    result = router.find('GET', '/folders/files/bolt.gif')
    expect(result.handler).toBe(getHandler)
    expect(result.status).toBe(200)

    result = router.find('GET', '/folders/files/bolt.hash.gif')
    expect(result.handler).toBeUndefined()
    expect(result.allowed).toStrictEqual([])
    expect(result.status).toBe(404)

    result = router.find('GET', '/folders/bolt .gif')
    expect(result.handler).toBeUndefined()
    expect(result.status).toBe(404)

    result = router.find('PUT', '/folders/files/bolt.gif')
    expect(result.handler).toBe(putHandler)
    expect(result.status).toBe(200)

    result = router.find('PUT', '/folders/files/bolt.hash.gif')
    expect(result.handler).toBeUndefined()
    expect(result.status).toBe(404)
    expect(result.allowed).toStrictEqual([])

    result = router.find('POST', '/folders/files/bolt.gif')
    expect(result.handler).toBeUndefined()
    expect(result.status).toBe(501)
    expect(result.allowed).toStrictEqual(['GET', 'PUT', 'HEAD'])
  })

  it('answers misses with 404 unless other methods handle the path', () => {
    router.add('GET', '/users', handler)
    router.add('PUT', '/users', handler)
    router.add('POST', '/posts', handler)

    const expectMiss = (
      method: string,
      path: string,
      status: number,
      allowed: string[]
    ) => {
      result = router.find(method, path)
      expect(result.handler).toBeUndefined()
      expect(result.status).toBe(status)
      expect(result.allowed).toStrictEqual(allowed)
    }

    // No method handles the path:
    expectMiss('POST', '/nothing', 404, [])
    expectMiss('DELETE', '/nothing', 404, [])
    expectMiss('OPTIONS', '/nothing', 404, [])
    // Other methods handle the path:
    expectMiss('POST', '/users', 405, ['GET', 'PUT', 'HEAD'])
    expectMiss('DELETE', '/users', 501, ['GET', 'PUT', 'HEAD'])
    expectMiss('OPTIONS', '/users', 200, ['GET', 'PUT', 'HEAD'])
    // GET and HEAD stay 404:
    expectMiss('GET', '/posts', 404, ['POST'])
    expectMiss('HEAD', '/posts', 404, ['POST'])
  })

  it('finds HEAD requests through GET routes', () => {
    const getHandler = () => {}
    const headHandler = () => {}
    router.add('GET', '/users', getHandler)
    router.add('GET', '/files', getHandler)
    router.add('HEAD', '/files', headHandler)

    expect(router.find('HEAD', '/users').handler).toBe(getHandler)
    expect(router.find('HEAD', '/files').handler).toBe(headHandler)
    expect(router.getAllowedMethods()).toStrictEqual(['GET', 'HEAD'])
    expect(router.getAllowedMethods('/users')).toStrictEqual(['GET', 'HEAD'])
    expect(router.getAllowedMethods('/files')).toStrictEqual(['GET', 'HEAD'])
    expect(router.find('POST', '/users').allowed).toStrictEqual(
      ['GET', 'HEAD']
    )
  })

  it('handles methods in any case', () => {
    router.add('get', '/users', handler)
    router.add('Post', '/users', handler)

    expect(router.find('GET', '/users').handler).toBe(handler)
    expect(router.find('post', '/users').handler).toBe(handler)
    expect(router.getAllowedMethods('/users', 'get')).toStrictEqual(['POST'])
    expect(router.toString('post')).toBe(router.toString('POST'))

    result = router.find('put', '/users')
    expect(result.status).toBe(501)
    expect(result.allowed).toStrictEqual(['GET', 'POST', 'HEAD'])
  })

  it('handles match-any nodes (catch-all)', () => {
    router.add('GET', '/static/**', handler)

    expect(router.toString()).toBe(
      deindent`
        / children=1
        └── static/ children=1
            └── ** handler() children=0
      `.trim()
    )

    result = router.find('GET', '/static')
    expect(result.handler).toBeUndefined()

    result = router.find('GET', '/static/*')
    expect(result.handler).toBe(handler)

    result = router.find('GET', '/static/js')
    expect(result.handler).toBe(handler)
    expect(result.params).toEqual({
      $$: 'js'
    })

    result = router.find('GET', '/static/css')
    expect(result.handler).toBe(handler)
    expect(result.params).toEqual({
      $$: 'css'
    })
  })

  it('handles match-any nodes (wildcard)', () => {
    router.add('GET', '/prefix/*/suffix', handler)

    expect(router.toString()).toBe(
      deindent`
        / children=1
        └── prefix/ children=1
            └── * children=1
                └── /suffix handler() children=0
      `.trim()
    )

    result = router.find('GET', '/prefix')
    expect(result.handler).toBeUndefined()

    result = router.find('GET', '/prefix/*')
    expect(result.handler).toBeUndefined()

    result = router.find('GET', '/prefix/hello/there')
    expect(result.handler).toBeUndefined()

    result = router.find('GET', '/prefix/hello/suffix')
    expect(result.handler).toBe(handler)
    expect(result.params).toEqual({
      $: 'hello'
    })

    result = router.find('GET', '/prefix/hello/there/suffix')
    expect(result.handler).toBeUndefined()
  })

  it('throws on wildcards inside segments', () => {
    for (const path of ['/files/*.json', '/files/**.json', '/files/a*/b']) {
      expect(() => router.add('GET', path, handler)).toThrow(
        `Unsupported wildcard in path: '${path}'.`
      )
    }
  })

  it('throws on several params in one segment', () => {
    for (const path of ['/a/:x-:y', '/a/:x:y/b']) {
      expect(() => router.add('GET', path, handler)).toThrow(
        `Unsupported params in path: '${path}'.`
      )
    }
  })

  it('throws on params inside segments after match-any nodes', () => {
    expect(() =>
      router.add('GET', '/files/**/tech-doc-:format', handler)
    ).toThrow(`Unsupported param after '**': 'tech-doc-:format'.`)
  })

  it('lets the route added last win of a param and a placeholder', () => {
    const paramHandler = () => {}
    const placeholderHandler = () => {}
    router.add('GET', '/books/:id', paramHandler)
    router.add('GET', '/books/*', placeholderHandler)
    result = router.find('GET', '/books/one')
    expect(result.handler).toBe(placeholderHandler)
    expect(result.params).toEqual({ $: 'one' })
  })

  it('numbers the params of multiple placeholders', () => {
    router.add('GET', '/books/*/chapters/*', handler)
    result = router.find('GET', '/books/one/chapters/two')
    expect(result.handler).toBe(handler)
    expect(result.params).toEqual({ $0: 'one', $1: 'two' })
  })

  it('numbers multiple placeholders after a match-any node', () => {
    router.add('GET', '/recipes/**/steps/*/notes/*', handler)
    result = router.find('GET', '/recipes/soups/stews/steps/3/notes/4')
    expect(result.handler).toBe(handler)
    expect(result.params).toEqual({ $$: 'soups/stews', $0: '3', $1: '4' })
  })

  it('handles match-any nodes added after placeholders', () => {
    createRoutes(router, [
      ['GET', '/a/*', 'placeholder'],
      ['GET', '/a/**', 'any']
    ])

    result = router.find('GET', '/a/b')
    expect(result.handler?.name).toBe('placeholder')
    expect(result.params).toEqual({ $: 'b' })

    result = router.find('GET', '/a/b/c')
    expect(result.handler?.name).toBe('any')
    expect(result.params).toEqual({ $$: 'b/c' })
  })

  it('handles params and placeholders at the same position', () => {
    createRoutes(router, [
      ['GET', '/a/:id/x', 'param'],
      ['GET', '/a/*/y', 'placeholder']
    ])

    result = router.find('GET', '/a/1/x')
    expect(result.handler?.name).toBe('param')
    expect(result.params).toEqual({ id: '1' })

    result = router.find('GET', '/a/1/y')
    expect(result.handler?.name).toBe('placeholder')
    expect(result.params).toEqual({ $: '1' })
  })

  it('tries the most specific match-any nodes first', () => {
    createRoutes(router, [
      ['GET', '/a/**', 'any'],
      ['GET', '/a/**/:action', 'action'],
      ['GET', '/a/**/edit', 'edit'],
      ['GET', '/a/**/edit/*', 'editAny']
    ])

    result = router.find('GET', '/a/b/c')
    expect(result.handler?.name).toBe('action')
    expect(result.params).toEqual({ $$: 'b', action: 'c' })

    result = router.find('GET', '/a/b/edit')
    expect(result.handler?.name).toBe('edit')
    expect(result.params).toEqual({ $$: 'b' })

    result = router.find('GET', '/a/b/edit/c')
    expect(result.handler?.name).toBe('editAny')
    expect(result.params).toEqual({ $$: 'b', $: 'c' })

    result = router.find('GET', '/a/b')
    expect(result.handler?.name).toBe('any')
  })

  it('replaces the handlers of re-added match-any nodes', () => {
    createRoutes(router, [
      ['GET', '/a/**', 'first'],
      ['GET', '/a/**', 'second']
    ])
    expect(router.find('GET', '/a/b').handler?.name).toBe('second')
  })

  it('matches the static text of match-any nodes literally', () => {
    router.add('GET', '/a/**/x.json', handler)
    router.add('GET', '/b/**/(x)/:id', handler)

    expect(router.find('GET', '/a/b/xajson').handler).toBeUndefined()
    expect(router.find('GET', '/a/b/x.json').handler).toBe(handler)
    expect(router.find('GET', '/b/c/x/1').handler).toBeUndefined()

    result = router.find('GET', '/b/c/(x)/1')
    expect(result.handler).toBe(handler)
    expect(result.params).toEqual({ $$: 'c', id: '1' })
  })

  it('supports any param names after match-any nodes', () => {
    router.add('GET', '/a/**/:my-id', handler)
    result = router.find('GET', '/a/b/c/1')
    expect(result.handler).toBe(handler)
    expect(result.params).toEqual({ '$$': 'b/c', 'my-id': '1' })
  })

  it('keeps params starting with $ apart from wildcards', () => {
    router.add('GET', '/a/*/:$x', handler)
    router.add('GET', '/b/**/:$$x', handler)

    result = router.find('GET', '/a/1/2')
    expect(result.handler).toBe(handler)
    expect(result.params).toEqual({ $: '1', $x: '2' })

    result = router.find('GET', '/b/1/2/3')
    expect(result.handler).toBe(handler)
    expect(result.params).toEqual({ $$: '1/2', $$x: '3' })
  })

  it('handles match-any nodes with suffixes', () => {
    createRoutes(router, [
      ['GET', '/static/**/suffix', 'one'],
      ['GET', '/static/**/suffix/**/more', 'two'],
      ['GET', '/static/**/suffix/*/1/:param/2', 'three'],
      ['GET', '/static/**/suffix/*/1/:param/2/**/end', 'four']
    ])

    expect(router.toString()).toBe(
      deindent`
        / children=1
        └── static/ children=4
            ├── **/suffix/*/1/:param/2/**/end four() children=0
            ├── **/suffix/*/1/:param/2 three() children=0
            ├── **/suffix/**/more two() children=0
            └── **/suffix one() children=0
      `.trim()
    )

    result = router.find('GET', '/static')
    expect(result.handler).toBeUndefined()

    result = router.find('GET', '/static/js')
    expect(result.handler).toBeUndefined()

    result = router.find('GET', '/static/one/prefix')
    expect(result.handler).toBeUndefined()

    result = router.find('GET', '/static/one/two/prefix')
    expect(result.handler).toBeUndefined()

    result = router.find('GET', '/static/one/suffix')
    expect(result.handler?.name).toBe('one')
    expect(result.params).toEqual({
      $$: 'one'
    })

    result = router.find('GET', '/static/one/two/suffix')
    expect(result.handler?.name).toBe('one')
    expect(result.params).toEqual({
      $$: 'one/two'
    })

    result = router.find('GET', '/static/one/two/suffix/three/four')
    expect(result.handler).toBeUndefined()

    result = router.find('GET', '/static/one/two/suffix/three/four/more')
    expect(result.handler?.name).toBe('two')
    expect(result.params).toEqual({
      $$0: 'one/two',
      $$1: 'three/four'
    })

    result = router.find('GET', '/static/one/two/suffix/three/1/bla/2')
    expect(result.handler?.name).toBe('three')
    expect(result.params).toEqual({
      $$: 'one/two',
      $: 'three',
      param: 'bla'
    })

    result = router.find('GET', '/static/one/two/suffix/three/1/bla/3')
    expect(result.handler).toBeUndefined()

    result = router.find(
      'GET',
      `/static/one/two/suffix/three/1/bla/2/what/ever/end`
    )
    expect(result.handler?.name).toBe('four')
    expect(result.params).toEqual({
      $: 'three',
      param: 'bla',
      $$0: 'one/two',
      $$1: 'what/ever'
    })
  })

  it('Allow match-any child-routes to coexist with other child-routes', () => {
    createRoutes(router, [
      ['POST', '/api/admin/pages'],
      ['POST', '/api/admin/pages/upload/items/**/file'],
      ['POST', '/api/admin/pages/upload/items/**/files'],
      ['POST', '/api/admin/pages/:id/child-pages']
    ])
    expect(router.toString('POST')).toBe(
      deindent`
        / children=1
        └── api/admin/pages ƒ() children=1
            └── / children=2
                ├── upload/items/ children=2
                │   ├── **/file ƒ() children=0
                │   └── **/files ƒ() children=0
                └── :id children=1
                    └── /child-pages ƒ() children=0
      `.trim()
    )

    result = router.find('POST', '/api/admin/pages/upload/items/1/file')
    expect(result.handler).not.toBeUndefined()

    result = router.find('POST', '/api/admin/pages/upload/items/1/2/file')
    expect(result.handler).not.toBeUndefined()
  })

  it('handles resources', () => {
    createRoutes(router, [
      ['GET', '/', 'root'],
      ['GET', '/geocoder', 'geocoder'],
      ['GET', '/geocoder/new', 'newGeocoder'],
      ['GET', '/geocoder/notify', 'notifyGeocoder'],
      // ['GET', '/geocoder/nnn', 'nnnGeocoder'],
      ['GET', '/geocoder/edit', 'editGeocoder'],
      ['GET', '/geocoder/edit/email', 'editEmailGeocoder'],
      ['GET', '/geocoder/edit/:item', 'editItemGeocoder'],
      ['GET', '/geocoder/exchange', 'exchangeGeocoder'],
      ['GET', '/geocoder/exchange/email', 'exchangeEmailGeocoder'],
      ['GET', '/geocoder/exchange/:item', 'exchangeItemGeocoder'],
      ['GET', '/geocoder/:id/echo', 'echoGeocoder'],
      ['GET', '/geocoder/:action', 'actionGeocoder'],
      ['GET', '/geocoder/**', 'anyGeocoder']
    ])

    expect(router.toString()).toBe(
      deindent`
        / root() children=1
        └── geocoder geocoder() children=1
            └── / children=4
                ├── n children=2
                │   ├── ew newGeocoder() children=0
                │   └── otify notifyGeocoder() children=0
                ├── e children=2
                │   ├── dit editGeocoder() children=1
                │   │   └── / children=2
                │   │       ├── email editEmailGeocoder() children=0
                │   │       └── :item editItemGeocoder() children=0
                │   └── xchange exchangeGeocoder() children=1
                │       └── / children=2
                │           ├── email exchangeEmailGeocoder() children=0
                │           └── :item exchangeItemGeocoder() children=0
                ├── :action actionGeocoder() children=1
                │   └── /echo echoGeocoder() children=0
                └── ** anyGeocoder() children=0
      `.trim()
    )
    result = router.find('GET', '')
    expect(result.handler).not.toBeUndefined()
    expect(result.params).toEqual({})

    result = router.find('GET', '/')
    expect(result.handler).not.toBeUndefined()
    expect(result.handler!.name).toBe('root')
    expect(result.params).toEqual({})

    result = router.find('GET', '/geocoder/delete')
    expect(result.handler).not.toBeUndefined()
    expect(result.handler!.name).toBe('actionGeocoder')
    expect(result.params).toEqual({ action: 'delete' })

    result = router.find('GET', '/geocoder/delete/any')
    expect(result.handler!.name).toBe('anyGeocoder')
    expect(result.params).toEqual({ $$: 'delete/any' })

    result = router.find('GET', '/geocoder/any/action')
    expect(result.handler).not.toBeUndefined()
    expect(result.handler!.name).toBe('anyGeocoder')
    expect(result.params).toEqual({ $$: 'any/action' })

    result = router.find('GET', '/geocoder/exchange/trekjs')
    expect(result.handler).not.toBeUndefined()
    expect(result.handler!.name).toBe('exchangeItemGeocoder')
    expect(result.params).toEqual({ item: 'trekjs' })

    result = router.find('GET', '/geocoder/exchange/trekjs/any')
    expect(result.handler!.name).toBe('anyGeocoder')

    result = router.find('GET', '/geocoder/exchange/email')
    expect(result.handler).not.toBeUndefined()
    expect(result.handler!.name).toBe('exchangeEmailGeocoder')

    result = router.find('GET', '/geocoder/exchange/email/any')
    expect(result.handler!.name).toBe('anyGeocoder')

    result = router.find('GET', '/geocoder/exchange')
    expect(result.handler).not.toBeUndefined()
    expect(result.handler!.name).toBe('exchangeGeocoder')

    result = router.find('GET', '/geocoder/edit/trekjs')
    expect(result.handler).not.toBeUndefined()
    expect(result.handler!.name).toBe('editItemGeocoder')

    result = router.find('GET', '/geocoder/edit/email')
    expect(result.handler).not.toBeUndefined()
    expect(result.handler!.name).toBe('editEmailGeocoder')

    result = router.find('GET', '/geocoder/edit/email/any')
    expect(result.handler!.name).toBe('anyGeocoder')

    result = router.find('GET', '/geocoder/edit')
    expect(result.handler).not.toBeUndefined()
    expect(result.handler!.name).toBe('editGeocoder')

    result = router.find('GET', '/geocoder/new')
    expect(result.handler).not.toBeUndefined()
    expect(result.handler!.name).toBe('newGeocoder')

    result = router.find('GET', '/geocoder/nnn')
    expect(result.handler).not.toBeUndefined()
    expect(result.handler!.name).toBe('actionGeocoder')

    result = router.find('GET', '/geocoder/new/any')
    expect(result.handler!.name).toBe('anyGeocoder')

    result = router.find('GET', '/geocoder')
    expect(result.handler).not.toBeUndefined()
    expect(result.handler!.name).toBe('geocoder')

    result = router.find('GET', '/geocoder//')
    expect(result.handler).toBeUndefined()

    result = router.find('GET', '/repos')
    expect(result.handler).toBeUndefined()
  })

  it('handles nested resources', () => {
    createRoutes(router, [
      ['GET', '/users', 'users'],
      ['GET', '/users/new', 'newUser'],
      ['GET', '/users/noi', 'newUser'],
      ['GET', '/users/nei', 'newUser'],
      ['GET', '/users/:id', 'user'],
      ['GET', '/users/:id/edit', 'editUser'],
      ['GET', '/users/:id/:hello/:good/:bad/ddd', 'editUser'],
      ['GET', '/users/:id/:action', 'actionUser'],
      ['GET', '/users/:userId/photos/:id', 'photo'],
      ['GET', '/users/:userId/books/:id', 'book'],
      ['GET', '/users/**', 'anyUser']
    ])

    expect(router.toString()).toBe(
      deindent`
        / children=1
        └── users users() children=1
            └── / children=3
                ├── n children=2
                │   ├── e children=2
                │   │   ├── w newUser() children=0
                │   │   └── i newUser() children=0
                │   └── oi newUser() children=0
                ├── :userId user() children=1
                │   └── / children=4
                │       ├── edit editUser() children=0
                │       ├── :action actionUser() children=1
                │       │   └── / children=1
                │       │       └── :good children=1
                │       │           └── / children=1
                │       │               └── :bad children=1
                │       │                   └── /ddd editUser() children=0
                │       ├── photos/ children=1
                │       │   └── :id photo() children=0
                │       └── books/ children=1
                │           └── :id book() children=0
                └── ** anyUser() children=0
      `.trim()
    )

    result = router.find('GET', '/users/610/books/987/edit')
    expect(result.handler).not.toBeUndefined()
    expect(result.handler!.name).toBe('anyUser')
    expect(result.params).toEqual({ $$: '610/books/987/edit' })

    result = router.find('GET', '/users/610/books/987')
    expect(result.handler).not.toBeUndefined()
    expect(result.handler!.name).toBe('book')
    expect(result.params).toEqual({ userId: '610', id: '987' })

    result = router.find('GET', '/users/610/photos')
    expect(result.handler).not.toBeUndefined()
    expect(result.handler!.name).toBe('actionUser')
    expect(result.params).toEqual({ id: '610', action: 'photos' })

    result = router.find('GET', '/users/610/photos/1024')
    expect(result.handler).not.toBeUndefined()
    expect(result.handler!.name).toBe('photo')
    expect(result.params).toEqual({ userId: '610', id: '1024' })

    result = router.find('GET', '/users/2323/delete')
    expect(result.handler).not.toBeUndefined()
    expect(result.handler!.name).toBe('actionUser')
    expect(result.params).toEqual({ id: '2323', action: 'delete' })

    result = router.find('GET', '/users/377/edit')
    expect(result.handler).not.toBeUndefined()
    expect(result.handler!.name).toBe('editUser')
    expect(result.params).toEqual({ id: '377' })

    result = router.find('GET', '/users/233')
    expect(result.handler).not.toBeUndefined()
    expect(result.handler!.name).toBe('user')
    expect(result.params).toEqual({ id: '233' })

    result = router.find('GET', '/users/new/preview')
    expect(result.handler).not.toBeUndefined()
    expect(result.handler!.name).toBe('actionUser')
    expect(result.params).toEqual({ id: 'new', action: 'preview' })

    result = router.find('GET', '/users/news')
    expect(result.handler).not.toBeUndefined()
    expect(result.handler!.name).toBe('user')
    expect(result.params).toEqual({ id: 'news' })

    result = router.find('GET', '/users/new')
    expect(result.handler).not.toBeUndefined()
    expect(result.handler!.name).toBe('newUser')

    result = router.find('GET', '/users')
    expect(result.handler).not.toBeUndefined()
    expect(result.handler!.name).toBe('users')

    result = router.find('GET', '/user')
    expect(result.handler).toBeUndefined()

    result = router.find('GET', '/repos')
    expect(result.handler).toBeUndefined()
  })

  describe('handles multiple resources', () => {
    const routes = [
      ['GET', '/users', 'users'],
      ['GET', '/users/new', 'newUser'],
      ['GET', '/users/:id', 'user'],
      ['GET', '/users/:id/:action', 'actionUser'],
      ['GET', '/users/:id/edit', 'editUser'],
      ['GET', '/users/:id/change', 'changeUser'],
      ['GET', '/users/:id/event', 'eventUser'],
      ['GET', '/photos', 'photos'],
      ['GET', '/photos/new', 'newPhoto'],
      ['GET', '/photos/:id', 'photo'],
      ['GET', '/photos/:id/:action', 'actionPhoto'],
      ['GET', '/photos/:id/edit', 'editPhoto'],
      ['GET', '/photos/:id/change', 'changePhoto'],
      ['GET', '/photos/:id/event', 'eventPhoto'],
      ['GET', '/books', 'books'],
      ['GET', '/books/new', 'newBook'],
      ['GET', '/books/:id', 'book'],
      ['GET', '/books/:id/:action', 'actionBook'],
      ['GET', '/books/:id/edit', 'editBook'],
      ['GET', '/books/:id/change', 'changeBook'],
      ['GET', '/books/:id/event', 'eventBook']
    ]

    it('parses routes into the correct tree', () => {
      createRoutes(router, routes)
      expect(router.toString()).toBe(
        deindent`
          / children=3
          ├── users users() children=1
          │   └── / children=2
          │       ├── new newUser() children=0
          │       └── :id user() children=1
          │           └── / children=3
          │               ├── :action actionUser() children=0
          │               ├── e children=2
          │               │   ├── dit editUser() children=0
          │               │   └── vent eventUser() children=0
          │               └── change changeUser() children=0
          ├── photos photos() children=1
          │   └── / children=2
          │       ├── new newPhoto() children=0
          │       └── :id photo() children=1
          │           └── / children=3
          │               ├── :action actionPhoto() children=0
          │               ├── e children=2
          │               │   ├── dit editPhoto() children=0
          │               │   └── vent eventPhoto() children=0
          │               └── change changePhoto() children=0
          └── books books() children=1
              └── / children=2
                  ├── new newBook() children=0
                  └── :id book() children=1
                      └── / children=3
                          ├── :action actionBook() children=0
                          ├── e children=2
                          │   ├── dit editBook() children=0
                          │   └── vent eventBook() children=0
                          └── change changeBook() children=0
        `.trim()
      )
    })

    it('results in expected parameters', () => {
      createRoutes(router, shuffle(routes))

      result = router.find('GET', '/books/377/change')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('changeBook')
      expect(result.params).toEqual({ id: '377' })

      result = router.find('GET', '/books/377/event')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('eventBook')
      expect(result.params).toEqual({ id: '377' })

      result = router.find('GET', '/books/377/edit')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('editBook')
      expect(result.params).toEqual({ id: '377' })

      result = router.find('GET', '/books/233')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('book')
      expect(result.params).toEqual({ id: '233' })

      result = router.find('GET', '/books/new')
      expect(result.handler!.name).toBe('newBook')
      expect(result.handler).not.toBeUndefined()

      result = router.find('GET', '/books')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('books')

      result = router.find('GET', '/users/377/change')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('changeUser')
      expect(result.params).toEqual({ id: '377' })

      result = router.find('GET', '/users/377/event')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('eventUser')
      expect(result.params).toEqual({ id: '377' })

      result = router.find('GET', '/users/377/edit')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('editUser')
      expect(result.params).toEqual({ id: '377' })

      result = router.find('GET', '/users/233')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('user')
      expect(result.params).toEqual({ id: '233' })

      result = router.find('GET', '/users/new')
      expect(result.handler!.name).toBe('newUser')
      expect(result.handler).not.toBeUndefined()

      result = router.find('GET', '/users')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('users')

      result = router.find('GET', '/photos/377/event')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('eventPhoto')
      expect(result.params).toEqual({ id: '377' })

      result = router.find('GET', '/photos/377/change')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('changePhoto')
      expect(result.params).toEqual({ id: '377' })

      result = router.find('GET', '/photos/377/edit')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('editPhoto')
      expect(result.params).toEqual({ id: '377' })

      result = router.find('GET', '/photos/233')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('photo')
      expect(result.params).toEqual({ id: '233' })

      result = router.find('GET', '/photos/new')
      expect(result.handler!.name).toBe('newPhoto')
      expect(result.handler).not.toBeUndefined()

      result = router.find('GET', '/photos')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('photos')
    })
  })

  describe('handles namespaces', () => {
    const routes = [
      ['GET', '/admin/articles', 'articles'],
      ['GET', '/admin/articles/new', 'newArticle'],
      ['GET', '/admin/articles/:id', 'article'],
      ['GET', '/admin/articles/:id/edit', 'editArticle']
    ]

    it('parses routes into the correct tree', () => {
      createRoutes(router, routes)
      expect(router.toString()).toBe(
        deindent`
          / children=1
          └── admin/articles articles() children=1
              └── / children=2
                  ├── new newArticle() children=0
                  └── :id article() children=1
                      └── /edit editArticle() children=0
        `.trim()
      )
    })

    it('results in expected parameters', () => {
      createRoutes(router, shuffle(routes))

      result = router.find('GET', '/admin/articles/377/edit')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('editArticle')
      expect(result.params).toEqual({ id: '377' })

      result = router.find('GET', '/admin/articles/233')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('article')
      expect(result.params).toEqual({ id: '233' })

      result = router.find('GET', '/admin/articles/new')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('newArticle')

      result = router.find('GET', '/admin/articles')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('articles')
    })
  })

  describe('handles multiple nested resources', () => {
    const routes = [
      ['GET', '/magazines/:mid/articles', 'articles'],
      ['GET', '/magazines/:mid/articles/new', 'newArticle'],
      ['GET', '/magazines/:mid/articles/:id', 'article'],
      ['GET', '/magazines/:mid/articles/:id/edit', 'editArticle'],
      ['GET', '/magazines/:m_id/photos', 'photos'],
      ['GET', '/magazines/:m_id/photos/new', 'newPhoto'],
      ['GET', '/magazines/:m_id/photos/:id', 'photo'],
      ['GET', '/magazines/:m_id/photos/:id/edit', 'editPhoto']
    ]

    it('parses routes into the correct tree', () => {
      createRoutes(router, routes)
      expect(router.toString()).toBe(
        deindent`
          / children=1
          └── magazines/ children=1
              └── :m_id children=1
                  └── / children=2
                      ├── articles articles() children=1
                      │   └── / children=2
                      │       ├── new newArticle() children=0
                      │       └── :id article() children=1
                      │           └── /edit editArticle() children=0
                      └── photos photos() children=1
                          └── / children=2
                              ├── new newPhoto() children=0
                              └── :id photo() children=1
                                  └── /edit editPhoto() children=0
        `.trim()
      )
    })

    it('results in expected parameters', () => {
      createRoutes(router, shuffle(routes))

      result = router.find('GET', '/magazines/233/articles/377')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('article')
      expect(result.params).toEqual({ mid: '233', id: '377' })

      result = router.find('GET', '/magazines/233/articles/377/edit')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('editArticle')
      expect(result.params).toEqual({ mid: '233', id: '377' })

      result = router.find('GET', '/magazines/233/articles/new')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('newArticle')
      expect(result.params).toEqual({ mid: '233' })

      result = router.find('GET', '/magazines/233/articles')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('articles')
      expect(result.params).toEqual({ mid: '233' })

      result = router.find('GET', '/magazines/233/photos/377/edit')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('editPhoto')
      expect(result.params).toEqual({ m_id: '233', id: '377' })

      result = router.find('GET', '/magazines/233/photos/377')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('photo')
      expect(result.params).toEqual({ m_id: '233', id: '377' })

      result = router.find('GET', '/magazines/233/photos/new')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('newPhoto')
      expect(result.params).toEqual({ m_id: '233' })

      result = router.find('GET', '/magazines/233/photos')
      expect(result.handler).not.toBeUndefined()
      expect(result.handler!.name).toBe('photos')
      expect(result.params).toEqual({ m_id: '233' })
    })
  })

  it('identifies unnamed handlers', () => {
    router.add('GET', '/function', function () {})
    router.add('GET', '/closure', () => {})
    expect(router.toString()).toBe(
      deindent`
        / children=2
        ├── function ƒ() children=0
        └── closure ƒ() children=0
      `.trim()
    )
  })

  it(`deals with paths not starting with '/'`, () => {
    router.add('GET', '/users', () => {})
    router.add('GET', '/wacky-path', () => {})
    expect(router.toString()).toBe(
      deindent`
        / children=2
        ├── users ƒ() children=0
        └── wacky-path ƒ() children=0
      `.trim()
    )
  })
})

function createFunc(name?: string) {
  return new Function(
    `return ${name ? `function ${name}(){}` : '() => {}'}`
  )()
}

function createRoutes(router: Router, routes: string[][]) {
  routes.forEach(([method, path, name]) => {
    router.add(method, path, createFunc(name))
  })
}
