import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import Choices from '@/components/admin-ui/Choices';
import Tasks, { Picker } from '@/components/admin-ui/Tasks';

describe('guided admin controls', () => {
  it('opens the group with the selected filter, with search and a way back', () => {
    const labels = ['New', 'In progress', 'Waiting', 'Closed'];
    const html = renderToStaticMarkup(
      <Choices as="ul" noun="filters" labels={labels} initialIndex={3}>
        {labels.map(name => <li key={name}>{name}</li>)}
      </Choices>,
    );
    expect(html).toContain('Find filters');
    expect(html).toContain('<li>Closed</li>');
    expect(html).not.toContain('<li>New</li>');
    expect(html).toContain('Previous filters');
    expect(html).toContain('4 of 4');
  });

  it('keeps both forms mounted and hides only the inactive one', () => {
    const html = renderToStaticMarkup(
      <Tasks label="Edit" names={['Details', 'Dates']}>
        <input name="details" /><input name="dates" />
      </Tasks>,
    );
    expect(html).toContain('name="details"');
    expect(html).toContain('name="dates"');
    expect(html).toMatch(/<div[^>]+hidden=""[^>]*><input name="dates"/);
  });

  it('shows the selected label before asking for another choice', () => {
    const html = renderToStaticMarkup(
      <Picker label="Status" options={[{ value: 'open', label: 'In progress' }]} value="open" onChange={() => {}} />,
    );
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('In progress');
    expect(html).not.toContain('>open<');
  });
});
