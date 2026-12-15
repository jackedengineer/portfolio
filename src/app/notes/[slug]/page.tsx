import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";

import { NoteActions } from "@/components/note-actions";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { addresses } from "@/lib/addresses";
import { formatDate, noteNumber } from "@/lib/note-format";
import { movedTo, publishedNote, publishedNotes, renderedNote } from "@/server/notes/public";
import { site } from "@content/site";

type Props = { params: Promise<{ slug: string }> };

/*
  Drawn for each request from the cached notes (src/server/notes/public.ts), so nothing here reads the
  database at build time and a publish shows on the next visit.
  https://nextjs.org/docs/app/guides/caching-without-cache-components#dynamic
*/
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const note = await publishedNote((await params).slug);
  if (!note) return { title: "Not found" };
  return {
    title: note.title,
    description: note.summary,
    // A page's alternates replace the layout's, so the feed is named again here.
    alternates: {
      canonical: addresses.note(note.slug),
      types: { "text/markdown": addresses.noteMarkdown(note.slug), "application/atom+xml": addresses.feed },
    },
    openGraph: {
      type: "article",
      siteName: site.name,
      title: note.title,
      description: note.summary,
      url: addresses.note(note.slug),
      publishedTime: note.publishedAt.toISOString(),
      modifiedTime: note.updatedAt.toISOString(),
    },
  };
}

export default async function NotePage({ params }: Props) {
  const { slug } = await params;
  // The cheap lookup comes first, so an address that was never published stops here.
  if (!(await publishedNote(slug))) {
    // A note that was moved leaves its old address behind, pointing at the new one.
    const moved = await movedTo(slug);
    if (moved) permanentRedirect(addresses.note(moved));
    notFound();
  }
  const rendered = await renderedNote(slug);
  if (!rendered) notFound();
  const { note, content, toc } = rendered;

  const older = (await publishedNotes()).find((other) => other.no < note.no);
  const meta = [`No. ${noteNumber(note.no)}`, note.topic, note.project].filter(Boolean).join(" · ");

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: note.title,
    description: note.summary,
    datePublished: note.publishedAt.toISOString(),
    dateModified: note.updatedAt.toISOString(),
    url: addresses.note(note.slug),
    author: { "@type": "Person", name: site.name, url: site.url },
  };

  return (
    <>
      <SiteHeader sheet={`note ${noteNumber(note.no)}`} current="notes" within />

      <main className="pt-[clamp(32px,4.5vw,64px)] pb-[clamp(48px,6vw,88px)]">
        <article className="sheet flex flex-col gap-8">
          <header className="flex flex-wrap items-start gap-x-[clamp(32px,4vw,64px)] gap-y-8">
            <div className="flex max-w-[44rem] min-w-0 flex-[999_1_520px] flex-col gap-5">
              <p className="label label-lg">{meta}</p>
              <h1 className="text-[clamp(38px,5.4vw,76px)] leading-none font-black tracking-[-0.025em] text-balance">
                {note.title}
              </h1>
              <p className="text-[clamp(20px,1.8vw,24px)] leading-[1.4]">{note.summary}</p>
              <p className="label label-lg">
                {note.sample && "Sample post · "}
                <time dateTime={note.publishedAt.toISOString().slice(0, 10)}>{formatDate(note.publishedAt)}</time> ·{" "}
                {note.minutes} min read
              </p>
            </div>
            <div className="flex min-w-0 flex-[1_1_200px] flex-col gap-5">
              {toc.length > 0 && (
                <nav aria-label="On this page" className="flex flex-col text-[16px]">
                  <p className="label label-lg pb-1.5">On this page</p>
                  {toc.map((entry) => (
                    <a key={entry.id} href={`#${entry.id}`} className="py-2">
                      {entry.text}
                    </a>
                  ))}
                </nav>
              )}
              <NoteActions link={addresses.note(note.slug)} markdown={addresses.noteMarkdown(note.slug)} />
            </div>
          </header>

          <div className="note-body">{content}</div>

          <Link
            href={older ? addresses.note(older.slug) : addresses.notes}
            className="logrow flex max-w-[44rem] flex-wrap items-baseline gap-x-5 gap-y-1 border-y-[length:var(--rule-heavy)] border-ink px-3.5 py-4.5"
          >
            <span className="label label-lg">{older ? `Next · No. ${noteNumber(older.no)}` : "That was the first entry"}</span>
            <span className="text-[clamp(22px,2.4vw,30px)] leading-[1.1] font-extrabold tracking-[-0.015em]">
              {older ? older.title : "All notes"} →
            </span>
          </Link>
        </article>
      </main>

      <SiteFooter note={`Note ${noteNumber(note.no)} of the log`} />

      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
    </>
  );
}
