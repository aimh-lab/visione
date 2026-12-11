// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { tick } from 'svelte';
import { createClassComponent } from 'svelte/legacy';
import ApiServiceSelect from './ApiServiceSelect.svelte';

function mount(props) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = createClassComponent({ component: ApiServiceSelect, target, props });
  return { target, component };
}

describe('ApiServiceSelect', () => {
  it('is hidden until a service is configured, then follows the list', async () => {
    const { target, component } = mount({ services: [], active: 'default', defaultUrl: 'https://built-in' });
    expect(target.querySelector('button')).toBeNull();

    component.$set({ services: [{ name: 'lhe', url: 'https://host:1' }] });
    await tick();
    target.querySelector('button').click();
    await tick();
    expect(target.textContent).toContain('lhe');

    component.$set({ services: [{ name: 'lhe', url: 'https://host:1' }, { name: 'mvk', url: 'https://host:2' }] });
    await tick();
    expect(target.textContent).toContain('mvk');
    expect(target.textContent).toContain('https://built-in');
  });
});
