import { project } from '../src/drive.js'
import { measure } from '../src/graph/course.js'
import { build } from 'vite'
import assert from 'node:assert/strict'

// Bundle the public storage calls only for this test, then run them against
// native IndexedDB in a fresh origin with every network request blocked.
export async function offlineChecks(browser) {
  const bundle = await build({
    configFile: false,
    logLevel: 'error',
    build: { write: false, lib: { entry: 'src/graph/storage.js', formats: ['iife'], name: 'storageChecks' } },
  })
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    const url = 'http://127.0.0.1:4173/'
    await page.route('**/*', (route) =>
      route.request().url() === url
        ? route.fulfill({ body: '<!doctype html>', contentType: 'text/html' })
        : route.abort(),
    )
    await page.goto(url)
    await context.setOffline(true)
    await page.addScriptTag({ content: bundle[0].output[0].code })
    const route = [
      [0, 0, 0],
      [0.001, 0, 0],
    ]
    const length = measure(project(route).points).at(-1).meters
    const result = await page.evaluate(
      async ({ route, length }) => {
        const { loadCourse, listCourses, saveCourse, saveRecord, deleteCourse, record } = storageChecks
        const check = (ok, msg) => {
          if (!ok) throw new Error(msg)
        }
        const request = (r) =>
          new Promise((resolve, reject) => {
            r.onsuccess = () => resolve(r.result)
            r.onerror = () => reject(r.error)
          })
        const done = (tx) =>
          new Promise((resolve, reject) => {
            tx.oncomplete = resolve
            tx.onabort = () => reject(tx.error)
          })
        const initial = indexedDB.open('relate-rally', 1)
        initial.onupgradeneeded = () => {
          for (const store of ['courses', 'records', 'catalog'])
            initial.result.createObjectStore(store, { keyPath: 'id' })
        }
        const old = await request(initial)
        const legacy = { id: 'old', surface: 'asphalt', name: 'Original', length: 100 }
        const tx = old.transaction(['catalog', 'courses', 'records'], 'readwrite')
        tx.objectStore('catalog').put(legacy)
        tx.objectStore('courses').put({
          ...legacy,
          route: [
            [0, 0, 0],
            [0, 0.001, 0],
          ],
        })
        tx.objectStore('records').put({ id: 'old', seconds: 41 })
        await done(tx)
        old.close()
        check((await listCourses())[0].best === 41 && !(await loadCourse('old')).manifest, 'v1 migration')
        const db = await request(indexedDB.open('relate-rally'))
        const count = () => request(db.transaction('assets').objectStore('assets').count())
        const canvas = document.createElement('canvas')
        const grid = new Float32Array([2, 1, 3, 4])
        const source = {
          name: 'First',
          id: 'a',
          surface: 'asphalt',
          length,
          route,
          terrain: { data: grid },
          imagery: { canvas },
        }
        const a = await saveCourse(source)
        await saveCourse({ ...source, id: 'b', name: 'Second' })
        check((await count()) === 2, 'shared asset count')
        const first = 'a@' + a.manifest.physics
        await saveRecord({ id: first, seconds: 32 })
        const active = { handlingV2: true }
        const current = first + '@handling-2'
        const setup = { livery: 3, assist: 'off', abs: false, tc: false, counter: false, manual: true, ruleset: 2 }
        await saveRecord({ id: current, seconds: 27, splits: [8, 17], setup })
        await saveRecord({ id: current, seconds: 30, setup: { ...setup, livery: 2 } })
        const c = indexedDB.open('relate-rally-coaching', 1)
        c.onupgradeneeded = () => c.result.createObjectStore('history')
        const coaching = await request(c)
        const seed = coaching.transaction('history', 'readwrite')
        for (const key of [first, current]) seed.objectStore('history').put([{ seconds: 100 }], key)
        await done(seed)
        const saved = await record(current)
        check(saved.seconds === 27 && saved.setup.livery === 3 && saved.splits[1] === 17, 'V2 provenance')
        check(Object.values(saved.bySetup).includes(30), 'independent car best')
        const paint = canvas.getContext('2d')
        paint.fillRect(0, 0, 30, 30)
        const repaint = await saveCourse(source)
        check(
          repaint.manifest.physics === a.manifest.physics &&
            repaint.manifest.appearance !== a.manifest.appearance,
          'cosmetic edit',
        )
        const best = async (id, settings) => (await listCourses(settings)).find((row) => row.id === id).best
        check((await best('a', active)) === 27 && (await best('old', active)) === null, 'V2 scope')
        check((await best('a')) === 32 && (await best('b')) === null, 'compatible record')
        const carry = { id: 'a', copy: 'copy', physics: a.manifest.physics }
        await saveCourse({ ...source, id: 'copy' }, carry)
        check((await best('copy')) === 32, 'copy matching best by request')
        check((await best('copy', active)) === 27, 'copy matching V2 best by request')
        await deleteCourse('copy')
        await saveCourse({ ...source, id: 'copy', grip: 0.5 }, carry)
        check((await best('copy')) === null && (await best('a')) === 32, 'no carry across physics')
        await deleteCourse('copy')
        const changed = await saveCourse({ ...source, grip: 0.5 })
        check((await best('a')) === null && (await best('a', active)) === null, 'changed grip')
        const second = 'a@' + changed.manifest.physics
        await saveRecord({ id: second, seconds: 55 })
        await saveCourse(source)
        check((await best('a')) === 32, 'prior history')
        const original = IDBObjectStore.prototype.put
        // A slower finish after a transient quota failure must flush the
        // pending winner, its splits and every fixed setup's fastest time.
        const finish = (seconds, livery) => saveRecord({
          id: second, seconds, splits: [seconds / 3, seconds * 2 / 3],
          setup: { ...setup, ruleset: 1, livery },
        })
        await finish(40, 0)
        IDBObjectStore.prototype.put = function (...args) {
          if (this.name === 'records') throw new DOMException('injected write failure', 'QuotaExceededError')
          return original.apply(this, args)
        }
        try {
          await finish(45, 3)
          await finish(30, 1)
        } finally {
          IDBObjectStore.prototype.put = original
        }
        const pending = await record(second)
        const times = (r) => Object.values(r.bySetup).sort().join(',')
        check(pending.seconds === 30 && times(pending) === '30,40,45', 'merge pending and saved setups')
        check((await finish(35, 2)).seconds === 30, 'recover faster pending best')
        const recovered = await request(db.transaction('records').objectStore('records').get(second))
        check(recovered.seconds === 30 && recovered.splits[1] === 20 && recovered.setup.livery === 1 &&
          times(recovered) === '30,35,40,45', 'persist pending splits and setups')
        for (const cause of ['AbortError', 'QuotaExceededError']) {
          IDBObjectStore.prototype.put = function (...args) {
            if (this.name === 'catalog') throw new DOMException('injected write failure', cause)
            return original.apply(this, args)
          }
          let failed
          try {
            await saveCourse({
              ...source,
              name: 'Must roll back',
              terrain: { data: new Float32Array([5, 5, 5, 5]) },
            })
          } catch (e) {
            failed = e.name
          } finally {
            IDBObjectStore.prototype.put = original
          }
          check(failed === cause && (await count()) === 3, 'transaction rollback ' + cause)
          const intact = await loadCourse('a')
          check(
            intact.name === 'First' && intact.terrain.data[0] === 2 && intact.imagery.canvas,
            'prior payload',
          )
        }
        const read = IDBObjectStore.prototype.get
        IDBObjectStore.prototype.get = function (...args) {
          if (['assets', 'courses'].includes(this.name)) throw new Error('catalog decoded an asset')
          return read.apply(this, args)
        }
        try {
          check((await listCourses()).length === 3, 'catalog')
        } finally {
          IDBObjectStore.prototype.get = read
        }
        const fine = await saveCourse({
          ...source,
          aerial: { canvas, ids: [1] },
        })
        check(
          fine.manifest.physics === a.manifest.physics && (await best('a')) === 32,
          'detail preserves best',
        )
        check((await loadCourse('a')).aerial.canvas, 'offline detail')
        const corrupt = db.transaction('assets', 'readwrite')
        corrupt.objectStore('assets').put(new Blob(['broken']), fine.manifest.assets.aerial)
        await done(corrupt)
        const standard = await loadCourse('a')
        check(!standard.aerial && standard.imagery.canvas, 'bad detail fallback')
        const bad = db.transaction('assets', 'readwrite')
        bad.objectStore('assets').put(new Blob(['broken']), repaint.manifest.assets.image)
        await done(bad)
        const noImage = await loadCourse('a')
        check(
          noImage.imagery === null && noImage.frozen.points.length === a.frozen.points.length,
          'bad image fallback',
        )
        await deleteCourse('a')
        check((await count()) === 2 && (await loadCourse('b')).imagery.canvas, 'shared asset survived')
        check(
          !(await record(first)) && !(await record(second)) && (await best('old')) === 41,
          'history cleanup',
        )
        check(!(await record(current)), 'V2 history cleanup')
        check((await request(coaching.transaction('history').objectStore('history').count())) === 0,
          'remove both histories')
        coaching.close()
        await deleteCourse('b')
        check((await count()) === 0, 'assets reclaimed')
        db.close()
        return 'passed'
      },
      { route, length },
    )
    assert.equal(result, 'passed')
  } finally {
    await context.close()
  }
}
