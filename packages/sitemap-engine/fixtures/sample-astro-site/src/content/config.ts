import { defineCollection, z } from "astro:content";

const blog = defineCollection({
  type: "content",
  schema: z.object({
    title: z.string(),
    pubDate: z.coerce.date(),
    author: z.string().optional(),
    draft: z.boolean().default(false),
    description: z.string().optional(),
    languages: z.array(z.string()).optional(),
  }),
});

export const collections = { blog };
