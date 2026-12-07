import { Input, Label, TextField } from "@heroui/react";
import type { Animation, Media, Sponsor, Team, ZoneContent } from "../types";
import { AnimationField } from "./AnimationField";
import { ContentPickerField } from "./ContentPicker";

interface Props {
  role: "image" | "video" | "text" | "animation";
  label: string;
  value: ZoneContent;
  onChange: (value: ZoneContent) => void;
  media: readonly Media[];
  sponsors: readonly Sponsor[];
  animations?: readonly Animation[];
  teams?: readonly Team[];
}

/** What goes in a zone: an image or logo (a sponsor's or a file's), a video, or a text. */
export function ContentField({ role, label, value, onChange, media, sponsors, animations = [], teams = [] }: Props) {
  if (role === "animation") return <AnimationField label={label} value={value} onChange={onChange} animations={animations} media={media} teams={teams} />;
  if (role === "text") {
    return (
      <TextField value={value?.type === "text" ? value.text : ""} onChange={(text) => onChange({ type: "text", text })}>
        <Label>{label}</Label>
        <Input maxLength={500} />
      </TextField>
    );
  }
  return <ContentPickerField role={role} label={label} value={value} onChange={onChange} media={media} sponsors={sponsors} />;
}
