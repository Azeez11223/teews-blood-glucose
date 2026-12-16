import { Button } from "@/components/ui/button";

export default function LoadState({ error, retry }) {
  return (
    <div className="flex flex-col items-center gap-3 py-10 text-center text-sm" role={error ? "alert" : "status"}>
      {error ? (
        <>
          <p className="text-destructive">{error}</p>
          <Button variant="outline" size="sm" onClick={retry}>Try again</Button>
        </>
      ) : (
        <div className="grid w-full max-w-lg gap-3 px-5 motion-safe:animate-pulse">
          <span className="sr-only">Loading…</span>
          <div className="bg-muted h-5 w-2/5 rounded-md" />
          <div className="bg-muted h-3 rounded-md" />
          <div className="bg-muted h-3 w-3/4 rounded-md" />
        </div>
      )}
    </div>
  );
}
