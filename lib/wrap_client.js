const EventEmitter = require('events').EventEmitter
const LauncherDownload = require('./launcher_download')
const spawn = require('child_process').spawn
const path = require('path')
const ygg = require('yggdrasil')()
const promisify = require('es6-promisify')
const auth = promisify(ygg.auth.bind(ygg))
const refresh = promisify(ygg.refresh.bind(ygg), { multiArgs: true })
const validate = promisify(ygg.validate.bind(ygg))
const fs = require('mz/fs')
const debug = require('debug')('minecraft-wrap')
const mcDefaultFolderPath = require('minecraft-folder-path')
const mkdirp = promisify(require('mkdirp'))

class WrapClient extends EventEmitter {
  // options.gameDir: directory the game runs in (saves, options...), defaults to clientPath
  // options.javaPath: java executable, defaults to `java`
  // options.os: linux, osx or windows, defaults to the current platform
  constructor (clientPath, version, maxMem = 1024, doneRegex = /\[.+\]: Narrator library successfully loaded/, options = {}) {
    super()
    this.clientPath = clientPath || mcDefaultFolderPath
    this.maxMem = maxMem
    this.doneRegex = doneRegex
    this.version = version
    this.gameDir = options.gameDir || this.clientPath
    this.javaPath = options.javaPath || 'java'
    this.os = options.os || { darwin: 'osx', win32: 'windows' }[process.platform] || 'linux'
    this.launcher = new LauncherDownload(this.clientPath, this.os)
  }

  prepare () {
    return this.launcher.getWholeClient(this.version).then(({ client, libraries, nativesPath }) => {
      this.minecraftJar = client
      this.libraries = libraries
      this.nativesPath = nativesPath
      return this.launcher.getVersionInfos(this.version)
    }).then(versionInfo => {
      this.versionInfo = versionInfo
      this.mainClass = versionInfo.mainClass
      this.minecraftArguments = versionInfo.minecraftArguments
    })
  }

  auth (username, password) {
    const doAuth = (auths) => {
      const updateProfile = (name) => {
        if (!auths.profiles) { auths.profiles = {} }
        auths.profiles[name] = {
          name,
          lastVersionId: this.version,
          allowedReleaseTypes: [
            'release',
            'snapshot'
          ]
        }
        auths.selectedProfile = name
      }

      let k
      if (!username && auths.selectedUser) { k = auths.selectedUser } else {
        k = Object.keys(auths.authenticationDatabase).filter(kuuid => auths.authenticationDatabase[kuuid].username === username)
        k = k.length === 0 ? null : k[0]
      }

      if (!this.version && auths.selectedProfile) {
        this.version = auths.profiles[auths.selectedProfile].lastVersionId
      }

      const initialAuth = () => {
        debug('initial auth')
        return auth({
          token: auths.clientToken ? auths.clientToken.replace(/-/g, '') : null,
          user: username,
          pass: password,
          requestUser: true
        })
          .then((data) => {
            const { accessToken, clientToken, selectedProfile: { id: wuuid, name: displayName }, user: { id: userid, properties: userProperties } } = data
            auths.clientToken = clientToken.replace(/(\w{8})(\w{4})(\w{4})(\w{4})(\w{12})/, '$1-$2-$3-$4-$5')
            const session = {
              displayName,
              userProperties,
              accessToken,
              userid,
              uuid: wuuid.replace(/(\w{8})(\w{4})(\w{4})(\w{4})(\w{12})/, '$1-$2-$3-$4-$5'),
              username
            }
            auths.authenticationDatabase[wuuid] = session
            auths.selectedUser = wuuid
            updateProfile(displayName)
            this.setAuthInfo(session.displayName, wuuid, session.accessToken, session.userProperties)
            return fs.writeFile(this.clientPath + '/launcher_profiles.json', JSON.stringify(auths, null, 2))
          })
      }

      if (k === null) {
        return initialAuth()
      } else {
        const session = auths.authenticationDatabase[k]
        auths.selectedUser = k
        updateProfile(session.displayName)
        debug('validating auth')

        return validate(session.accessToken)
          .then(() => {
            this.setAuthInfo(session.displayName, k, session.accessToken, session.userProperties)
            return fs.writeFile(this.clientPath + '/launcher_profiles.json', JSON.stringify(auths, null, 2))
          })
          .catch(() => {
            debug('refreshing auth')
            return refresh(session.accessToken, auths.clientToken.replace(/-/g, '')).then(([accessToken, data]) => {
              if (accessToken === null) { return initialAuth() }
              session.accessToken = accessToken
              this.setAuthInfo(session.displayName, k, session.accessToken, session.userProperties)
              return fs.writeFile(this.clientPath + '/launcher_profiles.json', JSON.stringify(auths, null, 2))
            }).catch(() => {
              debug('refreshing auth failed')
              return initialAuth()
            })
          })
      }
    }

    return fs.readFile(this.clientPath + '/launcher_profiles.json', 'utf8')
      .then(data => JSON.parse(data))
      .catch(() => mkdirp(this.clientPath).then(() => ({ authenticationDatabase: {} })))
      .then(auths => doAuth(auths))
  }

  // userType: 'msa' for microsoft accounts, the client disables online services (chat signing...) for 'legacy'
  setAuthInfo (playerName, uuid, accessToken, userProperties, userType = 'legacy') {
    this.auth_player_name = playerName
    this.userType = userType
    this.auth_uuid = uuid
    this.auth_access_token = accessToken
    this.userProperties = userProperties
    debug('auth info set')
  }

  // a rule list allows when its last matching rule allows; no features are enabled
  _allowed (rules) {
    if (!rules) return true
    const arch = process.arch === 'ia32' ? 'x86' : process.arch
    let allowed = false
    for (const { action, os, features } of rules) {
      if (features) continue
      if (os && os.name && os.name !== this.os) continue
      if (os && os.arch && os.arch !== arch) continue
      allowed = action === 'allow'
    }
    return allowed
  }

  _args (args, vars) {
    return args
      .flatMap(arg => typeof arg === 'string' ? [arg] : this._allowed(arg.rules) ? [].concat(arg.value) : [])
      .map(arg => arg.replace(/\$\{(\w+)\}/g, (m, k) => vars[k] !== undefined ? vars[k] : m))
  }

  start () {
    return new Promise((resolve) => {
      const assetsRoot = path.join(this.clientPath, 'assets')
      const classpath = [...new Set([...this.libraries, this.minecraftJar])].join(path.delimiter)
      const vars = {
        auth_player_name: this.auth_player_name,
        version_name: this.version,
        game_directory: this.gameDir,
        assets_root: assetsRoot,
        assets_index_name: this.version, // LauncherDownload saves the index as indexes/<version>.json
        auth_uuid: this.auth_uuid,
        auth_access_token: this.auth_access_token,
        clientid: '',
        auth_xuid: '',
        user_type: this.userType,
        version_type: this.versionInfo.type,
        natives_directory: this.nativesPath,
        launcher_name: 'minecraft-wrap',
        launcher_version: '1',
        classpath,
        // <= 1.8
        user_properties: this.userProperties ? JSON.stringify(this.userProperties) : '{}',
        // <= 1.6
        game_assets: assetsRoot,
        auth_session: this.auth_access_token
      }

      // >= 1.13 describes its arguments with rules, older versions use a flat minecraftArguments string
      const { arguments: modernArgs } = this.versionInfo
      const jvmArgs = modernArgs && modernArgs.jvm
        ? this._args(modernArgs.jvm, vars)
        : ['-Djava.library.path=' + this.nativesPath, '-cp', classpath]
      const gameArgs = modernArgs
        ? this._args(modernArgs.game, vars)
        : this._args(this.minecraftArguments.split(' '), vars)
      const args = ['-Xmx' + this.maxMem + 'M', ...jvmArgs, this.mainClass, ...gameArgs]
      debug('starting client')

      this.client = spawn(this.javaPath, args, {
        stdio: 'pipe',
        cwd: this.gameDir
      })
      this.client.stdin.setEncoding('utf8')
      this.client.stdout.setEncoding('utf8')
      this.client.stderr.setEncoding('utf8')
      let buffer = ''
      this.client.stdout.on('data', onData)
      this.client.stderr.on('data', onData)

      const self = this
      function onData (data) {
        buffer += data
        const lines = buffer.split('\n')
        const len = lines.length - 1
        for (let i = 0; i < len; ++i) {
          self.client.emit('line', lines[i])
        }
        buffer = lines[lines.length - 1]
      }

      this.client.on('line', onLine)
      this.client.on('line', (line) => {
        process.stderr.write('.')
        this.emit('line', line)
      })
      function onLine (line) {
        const regex = self.doneRegex

        if (regex.test(line)) {
          self.client.removeListener('line', onLine)
          return resolve()
        }
      }
    })
  }

  stop () {
    return new Promise((resolve) => {
      if (!this.client) {
        resolve()
        return
      }
      this.client.kill()
      this.client.on('close', () => {
        this.client = null
        resolve()
      })
    })
  }
}

module.exports = WrapClient
