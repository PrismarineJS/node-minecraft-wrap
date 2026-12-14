/* eslint-env mocha */

const minecraftWrap = require('../')
const assert = require('assert')
const crypto = require('crypto')
const fs = require('fs')
const http = require('http')
const os = require('os')
const path = require('path')
const testedVersions = require('./tested_versions.json')

describe('client downloads', () => {
  it('keeps the previous file until a replacement passes validation', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minecraft-wrap-test-'))
    const file = `${dir}/client.jar`
    let body = 'too long'
    const server = http.createServer((req, res) => res.end(body))
    try {
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
      const client = {
        url: `http://127.0.0.1:${server.address().port}/client.jar`,
        size: 3,
        sha1: crypto.createHash('sha1').update('new').digest('hex')
      }
      const launcher = new minecraftWrap.LauncherDownload(dir)
      launcher.versionsInfos.test = { downloads: { client } }
      fs.writeFileSync(file, 'old')

      await assert.rejects(launcher.getClient('test', file), /wrong size/)
      assert.strictEqual(fs.readFileSync(file, 'utf8'), 'old')
      body = 'bad'
      await assert.rejects(launcher.getClient('test', file), /wrong sha1/)
      assert.strictEqual(fs.readFileSync(file, 'utf8'), 'old')
      assert.deepStrictEqual(fs.readdirSync(dir), ['client.jar'])

      body = 'new'
      assert.strictEqual(await launcher.getClient('test', file), file)
      assert.strictEqual(fs.readFileSync(file, 'utf8'), 'new')
    } finally {
      server.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

for (const version of testedVersions) {
  describe(`Download ${version}`, function () {
    this.timeout(10 * 60 * 1000)
    it('Can download the client', done => {
      minecraftWrap.downloadClient(version, `${version}-client.jar`, err => {
        if (err) return done(err)
        fs.unlinkSync(`${version}-client.jar`)
        done()
      })
    })

    it('Can download the server', done => {
      minecraftWrap.downloadServer(version, `${version}-server.jar`, err => {
        if (err) return done(err)
        fs.unlinkSync(`${version}-server.jar`)
        done()
      })
    })
  })
}
