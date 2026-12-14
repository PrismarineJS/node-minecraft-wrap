#!/usr/bin/env node

const WrapClient = require('../').WrapClient
const fs = require('fs')
const path = require('path')
const { isatty } = require('tty')

const args = process.argv.slice(2)
if (args[0] === '--password-stdin') {
  args.shift()
  if (!args[2] || args.length > 4 || isatty(0)) {
    console.error('Usage: runMinecraft --password-stdin <minecraft dir> <version> <username> [stop] < password-file')
    process.exit(1)
  }
  const password = fs.readFileSync(0, 'utf8').replace(/\r?\n$/, '')
  if (!password) {
    console.error('Expected a password on stdin')
    process.exit(1)
  }
  args.splice(3, 0, password)
}

const [dir, version, username, password, stop] = args
const clientPath = dir && !path.isAbsolute(dir) ? path.join(process.cwd(), dir) : dir
const vClient = new WrapClient(clientPath, version)
vClient.on('line', function (line) {
  console.log(line)
})

Promise.resolve()
  .then(() => vClient.auth(username, password))
  .then(() => console.log('User logged in !'))
  .then(() => vClient.prepare())
  .then(() => console.log('Client prepared !'))
  .then(() => vClient.start())
  .then(() => {
    console.log('Client Started !')
  })
  .then(() => {
    if (stop) {
      setTimeout(() => {
        vClient.stop()
          .then(() => {
            console.log('Client Stopped !')
          })
          .catch((err) => {
            console.log(err)
          })
      }, 3000)
    }
  })
  .catch((err) => {
    console.log(err)
  })
