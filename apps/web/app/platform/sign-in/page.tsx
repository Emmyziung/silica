import { redirect } from "next/navigation";
import { currentOperator } from "../../server/operator-session";
import { OperatorAuthForm } from "../operator-auth-form";

export default async function OperatorSignIn() {
  if (await currentOperator()) redirect("/platform");
  return <OperatorAuthForm enrollment={false} />;
}
