import {
  createHash,
  createSign,
  generateKeyPairSync,
  randomBytes,
  type KeyObject,
} from 'node:crypto'

// A passkey in software: what a browser and a device answer to the WebAuthn
// options the API hands out, with the device's own check (UV) done. ES256,
// no attestation.

const b64url = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url')
const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest()

function cborBytes(bytes: Uint8Array): Buffer {
  const head =
    bytes.length < 24
      ? Buffer.from([0x40 + bytes.length])
      : bytes.length < 256
        ? Buffer.from([0x58, bytes.length])
        : Buffer.from([0x59, bytes.length >> 8, bytes.length & 0xff])
  return Buffer.concat([head, bytes])
}

const cborText = (text: string) =>
  Buffer.concat([Buffer.from([0x60 + text.length]), Buffer.from(text)])

export interface SoftwarePasskey {
  id: string
  /** The answer to `generate-register-options`, as the body of `verify-registration`. */
  register(options: { challenge: string }): unknown
  /** The answer to `generate-authenticate-options`, as the body of `verify-authentication`. */
  assert(options: { challenge: string }): unknown
}

export function softwarePasskey(origin: string, { verifiesUser = true } = {}): SoftwarePasskey {
  const rpIdHash = sha256(new URL(origin).hostname)
  const credentialId = randomBytes(16)
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const id = b64url(credentialId)
  const userPresent = 0x01
  const userVerified = verifiesUser ? 0x04 : 0
  const signCount = Buffer.alloc(4)

  const clientData = (type: string, challenge: string) =>
    Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }))

  function coseKey(key: KeyObject): Buffer {
    const jwk = key.export({ format: 'jwk' })
    return Buffer.concat([
      Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21]),
      cborBytes(Buffer.from(jwk.x!, 'base64url')),
      Buffer.from([0x22]),
      cborBytes(Buffer.from(jwk.y!, 'base64url')),
    ])
  }

  return {
    id,
    register({ challenge }) {
      const attested = 0x40
      const authData = Buffer.concat([
        rpIdHash,
        Buffer.from([userPresent | userVerified | attested]),
        signCount,
        Buffer.alloc(16),
        Buffer.from([0, credentialId.length]),
        credentialId,
        coseKey(publicKey),
      ])
      const attestationObject = Buffer.concat([
        Buffer.from([0xa3]),
        cborText('fmt'),
        cborText('none'),
        cborText('attStmt'),
        Buffer.from([0xa0]),
        cborText('authData'),
        cborBytes(authData),
      ])
      return {
        id,
        rawId: id,
        type: 'public-key',
        response: {
          clientDataJSON: b64url(clientData('webauthn.create', challenge)),
          attestationObject: b64url(attestationObject),
          transports: ['internal'],
        },
        clientExtensionResults: {},
        authenticatorAttachment: 'platform',
      }
    },
    assert({ challenge }) {
      const authData = Buffer.concat([
        rpIdHash,
        Buffer.from([userPresent | userVerified]),
        signCount,
      ])
      const clientDataJSON = clientData('webauthn.get', challenge)
      const signature = createSign('SHA256')
        .update(Buffer.concat([authData, sha256(clientDataJSON)]))
        .sign(privateKey)
      return {
        id,
        rawId: id,
        type: 'public-key',
        response: {
          clientDataJSON: b64url(clientDataJSON),
          authenticatorData: b64url(authData),
          signature: b64url(signature),
        },
        clientExtensionResults: {},
        authenticatorAttachment: 'platform',
      }
    },
  }
}
