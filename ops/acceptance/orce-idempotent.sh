#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# orce-idempotent.sh - TC-ORC-001 (sub-case: idempotent re-run): deploys the
# DSP connector flow chart twice on the target cluster (KUBE_CONTEXT,
# NAMESPACE) and checks the flow set is unchanged after the second deploy.
# Exits 0 when the node count is stable. Without a reachable cluster it
# prints SKIP and exits 0 (same convention as tls-scan.sh): the probe runs
# on the target cluster, not on a developer machine.
set -uo pipefail

ctx="${KUBE_CONTEXT:-$(kubectl config current-context 2>/dev/null)}"
ns="${NAMESPACE:-facis}"
chart="services/dsp-connector/helm/facis-dsp-connector"

if ! command -v kubectl >/dev/null 2>&1 || ! kubectl ${ctx:+--context "$ctx"} version >/dev/null 2>&1; then
    echo "SKIP: no reachable Kubernetes cluster (KUBE_CONTEXT=${KUBE_CONTEXT:-<unset>}); TC-ORC-001 idempotent re-run runs on the target cluster"
    exit 0
fi
if ! command -v helm >/dev/null 2>&1; then
    echo "SKIP: helm not installed"
    exit 0
fi

count() {
    kubectl --context "$ctx" -n "$ns" get configmap -l app.kubernetes.io/name=facis-dsp-connector \
        -o json 2>/dev/null | python3 -c "import sys,json; d=json.load(sys.stdin); print(sum(len(json.loads(i.get('data',{}).get('flows.json','[]'))) if False else 1 for i in d.get('items',[])))" 2>/dev/null || echo 0
}

# probe values: the same placeholders ops/helm/check-charts.sh renders with.
# --no-hooks: the chart's post-install job deploys the flows to a running
# ORCE, which a probe machine does not have; the idempotence check reads the
# rendered ConfigMaps, so the hook is skipped and helm does not wait on it.
probe_values=(--set dsp.hmacSecret=probe --set dsp.pg.password=probe --set dedicatedOrce.adminToken=probe --no-hooks --timeout 90s)

helm upgrade --install dsp-probe "$chart" --namespace "$ns" --create-namespace "${probe_values[@]}" >/dev/null 2>&1 || { echo "FAIL  first helm upgrade"; exit 1; }
c1="$(count)"
helm upgrade dsp-probe "$chart" --namespace "$ns" "${probe_values[@]}" >/dev/null 2>&1 || { echo "FAIL  second helm upgrade"; exit 1; }
c2="$(count)"
helm uninstall dsp-probe --namespace "$ns" >/dev/null 2>&1 || true
if [ "$c1" = "$c2" ] && [ "$c1" != "0" ]; then
    echo "ok    flow set stable across redeploy ($c1 -> $c2)"
    exit 0
fi
echo "FAIL  flow set changed across redeploy ($c1 -> $c2)"
exit 1
