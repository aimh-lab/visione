import { describe, it, expect } from 'vitest';
import { normalizeApiServices, validateApiServices, resolveActiveApiService, normalizeServiceUrl } from './apiServices.js';

describe('apiServices', () => {
  it('normalizes URLs: scheme added, trailing slashes removed', () => {
    expect(normalizeServiceUrl(' host:8000/ ')).toBe('https://host:8000');
    expect(normalizeServiceUrl('http://host:8000')).toBe('http://host:8000');
    expect(normalizeServiceUrl('')).toBe('');
  });

  it('keeps complete rows, once per name, never the built-in name', () => {
    expect(normalizeApiServices([
      { name: ' lhe ', url: 'a:1' },
      { name: 'LHE', url: 'b:2' },
      { name: 'mvk', url: '' },
      { name: '', url: 'c:3' },
      { name: 'default', url: 'd:4' },
      { name: 'v3c', url: 'https://e:5/' }
    ])).toEqual([{ name: 'lhe', url: 'https://a:1' }, { name: 'v3c', url: 'https://e:5' }]);
    expect(normalizeApiServices(null)).toEqual([]);
  });

  it('reports one problem per row being edited; empty rows are fine', () => {
    expect(validateApiServices([
      { name: '', url: '' },
      { name: 'lhe', url: '' },
      { name: '', url: 'x:1' },
      { name: 'Default', url: 'x:1' },
      { name: 'a', url: 'x:1' },
      { name: 'A', url: 'y:1' },
      { name: 'b', url: 'http://bad host' },
      { name: 'c', url: 'host:1' }
    ])).toEqual([null, 'URL required', 'Name required', expect.stringContaining('reserved'), 'Duplicate name', 'Duplicate name', 'Invalid URL', null]);
  });

  it('resolves the active service, falling back to the built-in one', () => {
    const services = [{ name: 'lhe', url: 'https://a:1' }];
    expect(resolveActiveApiService(services, 'LHE', 'https://def')).toEqual({ name: 'lhe', url: 'https://a:1', isDefault: false });
    expect(resolveActiveApiService(services, 'gone', 'https://def')).toEqual({ name: 'default', url: 'https://def', isDefault: true });
    expect(resolveActiveApiService(services, '', '')).toEqual({ name: 'default', url: '', isDefault: true });
  });
});
