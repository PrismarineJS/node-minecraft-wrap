const fs = require('fs')
const fetch = require('node-fetch')
const Zip = require('adm-zip')
const path = require('path')
const stream = require('stream')
const util = require('util')
const pipeline = util.promisify(stream.pipeline)
const https = require('https')
const head = (url) => new Promise((resolve, reject) => https.request(url, { method: 'HEAD' }, resolve).on('error', reject).end())

/**
 * download a file
 * @param {string} url
 * @param {string} output
 * @returns {Promise<void>}
 */
async function downloadFile (url, output) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`unexpected response ${response.statusText}`)
  return await pipeline(response.body, fs.createWriteStream(output))
}

async function downloadServer (os, version, outputPath = 'bds-', suffixVersion = false) {
  process.chdir(process.cwd())
  const verStr = version.split('.').slice(0, 3).join('.')
  const dir = outputPath + (suffixVersion ? version : '')

  if (fs.existsSync(dir) && fs.readdirSync(dir).length) {
    process.chdir(outputPath + (suffixVersion ? version : '')) // Enter server folder
    return verStr
  }
  try { fs.mkdirSync(dir) } catch { }

  process.chdir(outputPath + (suffixVersion ? version : '')) // Enter server folder
  const url = (os, version) => `https://minecraft.azureedge.net/bin-${os}/bedrock-server-${version}.zip`

  let foundUrl = false

  for (let i = 0; i < 8; i++) { // Check for the latest server build for version (major.minor.patch.BUILD)
    const u = url(os, `${verStr}.${String(i).padStart(2, '0')}`)
    console.info('Opening', u)
    const ret = await head(u)
    if (ret.statusCode === 200) {
      foundUrl = u
      console.info('Found server', ret.statusCode)
      break
    }
  }
  if (!foundUrl) throw Error(`did not find server bin for ${os} ${version}`)
  console.info('🔻 Downloading', foundUrl)
  await downloadFile(foundUrl, 'bds.zip')
  console.info('⚡ Unzipping')
  const archive = new Zip('bds.zip')
  if (process.platform === 'linux' && os === 'linux') {
    const server = archive.getEntries().find(entry => path.posix.normalize(entry.entryName) === 'bedrock_server')
    if (!server) throw new Error('bedrock_server is missing from the Linux server archive')
    // Create the executable with its final permissions before extracting the other files.
    fs.writeFileSync('bedrock_server', server.getData(), { flag: 'wx', mode: 0o755 })
    archive.deleteFile(server)
  }
  archive.extractAllTo(process.cwd())
  return verStr
}

module.exports = { downloadServer }
