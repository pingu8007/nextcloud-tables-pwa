import { describe, expect, it } from 'vitest'
import { addressSpaceInit, knownAddressSpace } from '../src/lib/local-network'

describe('local network address spaces', () => {
  it('classifies hosts by name', () => {
    expect(knownAddressSpace('localhost')).toBe('loopback')
    expect(knownAddressSpace('app.localhost')).toBe('loopback')
    expect(knownAddressSpace('127.0.0.1')).toBe('loopback')
    expect(knownAddressSpace('[::1]')).toBe('loopback')
    for (const h of ['10.0.0.5', '172.16.0.1', '172.31.255.1', '192.168.1.20', '169.254.3.4', 'nas.local', 'fd12::1', '[fe80::1]']) {
      expect(knownAddressSpace(h), h).toBe('local')
    }
    for (const h of ['172.32.0.1', '8.8.8.8', 'cloud.example.com', '2001:db8::1', '256.1.1.1']) {
      expect(knownAddressSpace(h), h).toBeNull()
    }
  })

  it('marks requests to known private addresses with targetAddressSpace', () => {
    expect(addressSpaceInit('http://192.168.1.20')).toEqual({ targetAddressSpace: 'local' })
    expect(addressSpaceInit('http://127.0.0.1:8080')).toEqual({ targetAddressSpace: 'loopback' })
    expect(addressSpaceInit('https://cloud.example.com')).toEqual({})
  })
})
