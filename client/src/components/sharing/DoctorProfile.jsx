import { Field, ActionError } from "@/components/Controls";
import LoadState from "@/components/LoadState";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import useAction from "@/hooks/useAction";
import useResource from "@/hooks/useResource";
import api from "@/services/api";

export function CredentialFields({ profile }) {
  return <>
    <Field label="Specialization" name="specialization" defaultValue={profile.specialization ?? ""} required maxLength={120} />
    <Field label="Qualification" name="qualification" defaultValue={profile.qualification ?? ""} required maxLength={180} />
    <Field label="Medical registration number" name="registration_number" defaultValue={profile.registration_number ?? ""} required maxLength={80} />
    <Field label="Years of experience" name="experience_years" type="number" min={0} max={90}
      defaultValue={profile.experience_years ?? ""} required />
  </>;
}

export default function DoctorProfile({ refresh, revision }) {
  const { data, error, retry } = useResource("/doctor-profile", revision, 30000);
  const action = useAction();
  if (!data) return <LoadState error={error} retry={retry} />;
  const { profile } = data;
  const verified = profile.verification_status === "verified";
  function submit(event) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    action.run(() => api.put("/doctor-profile", fields), refresh);
  }
  return (
    <Card className="min-w-0 gap-4 p-6">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-semibold">Professional profile</h2>
        <Badge variant="secondary">{profile.verification_status}</Badge>
      </div>
      <p className="text-muted-foreground text-sm">
        {verified ? `Your doctor code is ${data.doctorCode}. Patients decide who can view their records.`
          : "Submit your credentials for administrative review. Patient records are unavailable until approval."}
      </p>
      {profile.review_note && <p className="bg-muted rounded-md p-3 text-sm wrap-anywhere">Review: {profile.review_note}</p>}
      <form onSubmit={submit} key={profile.submission}>
        <fieldset className="grid gap-5 md:grid-cols-2" disabled={verified || action.pending}>
          <CredentialFields profile={profile} />
          {!verified && <Button className="justify-self-start">Submit for review</Button>}
          <ActionError error={action.error} />
        </fieldset>
      </form>
      {!verified && <Button className="justify-self-start" variant="outline" onClick={() => location.reload()}>Refresh approval status</Button>}
    </Card>
  );
}
