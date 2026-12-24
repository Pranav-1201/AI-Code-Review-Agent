import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";

interface ExplanationSourceBadgeProps {
  source?: string;
  className?: string;
}

/**
 * Labels which layer wrote a file's explanation: the Anthropic LLM layer
 * ("llm", grounded in deterministic findings — it paraphrases, it does not
 * detect) or the deterministic template layer ("deterministic"). Lets a reader
 * see how much of the prose is generated vs rule-based. Undefined/unknown →
 * nothing rendered (backward compatible with reports that predate the label).
 */
export function ExplanationSourceBadge({ source, className }: ExplanationSourceBadgeProps) {
  if (source === "llm") {
    return (
      <Badge
        variant="outline"
        title="A language model wrote this text from the findings. The findings themselves come from fixed rules."
        className={cn("bg-secondary text-foreground border-border text-[10px]", className)}
      >
        Worded by a language model
      </Badge>
    );
  }
  if (source === "deterministic") {
    return (
      <Badge
        variant="outline"
        title="This text comes from fixed templates. No language model was used."
        className={cn("bg-secondary text-muted-foreground border-border text-[10px]", className)}
      >
        Worded by rules
      </Badge>
    );
  }
  return null;
}
