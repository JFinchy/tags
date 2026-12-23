'use client';

import { Container, Grid, Stack } from '@tag-manager/ui';

export default function ShowcasePage() {
  return (
    <Container size="lg" padding="lg" className="py-12">
      <Stack gap="lg">
        <h1 className="text-4xl font-bold">Component Showcase</h1>

        <section>
          <h2 className="text-2xl font-semibold mb-4">Container</h2>
          <Container
            size="md"
            padding="md"
            className="bg-neutral-100 dark:bg-neutral-800 rounded-lg"
          >
            <p>This is a container component. It centers its content and applies a max-width.</p>
          </Container>
        </section>

        <section>
          <h2 className="text-2xl font-semibold mb-4">Stack</h2>
          <Stack gap="md" className="p-4 bg-neutral-100 dark:bg-neutral-800 rounded-lg">
            <div className="bg-primary text-primary-content p-2 rounded">Stacked Item 1</div>
            <div className="bg-primary text-primary-content p-2 rounded">Stacked Item 2</div>
            <div className="bg-primary text-primary-content p-2 rounded">Stacked Item 3</div>
          </Stack>
        </section>

        <section>
          <h2 className="text-2xl font-semibold mb-4">Grid</h2>
          <Grid columns={3} gap="md" className="p-4 bg-neutral-100 dark:bg-neutral-800 rounded-lg">
            <div className="bg-secondary text-secondary-content p-4 rounded">Grid Item 1</div>
            <div className="bg-secondary text-secondary-content p-4 rounded">Grid Item 2</div>
            <div className="bg-secondary text-secondary-content p-4 rounded">Grid Item 3</div>
            <div className="bg-secondary text-secondary-content p-4 rounded">Grid Item 4</div>
            <div className="bg-secondary text-secondary-content p-4 rounded">Grid Item 5</div>
            <div className="bg-secondary text-secondary-content p-4 rounded">Grid Item 6</div>
          </Grid>
        </section>
      </Stack>
    </Container>
  );
}
