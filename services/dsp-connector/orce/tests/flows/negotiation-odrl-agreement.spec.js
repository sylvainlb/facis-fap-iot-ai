/* eslint-disable */
//
// negotiation-odrl-agreement.spec.js — CR Flow D / TC-GOV-001: when the
// negotiation.permit gate finalizes a negotiation, the record carries an
// odrl:Agreement instance built from the contract template in
// orce/config/contracts.json (matched via the offer's contractType), with
// the counterparty as odrl:assignee and the date-window + role constraints
// from the template. Runs the real dsp-neg-create / dsp-neg-check-permit
// func strings via ../harness/run-node.js.
//
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { runNode } = require('../harness/run-node.js');

const FLOW = path.join(__dirname, '..', '..', 'flows', 'facis-dsp-negotiations.json');
const CONTRACTS = path.join(__dirname, '..', '..', 'config', 'contracts.json');

const CATALOGUE = [
    {
        id: 'dataset:facis:net-grid-hourly',
        offers: [
            { id: 'offer:facis:net-grid-hourly:read', contractType: 'urn:facis:contract:net-grid-hourly:analytics-h1-2026' },
            { id: 'offer:facis:net-grid-hourly:operations-recent', contractType: 'urn:facis:contract:net-grid-hourly:operations-recent' }
        ]
    }
];

async function createThenFinalize(offerId) {
    const globalCtx = new Map([
        ['dspCatalogue', CATALOGUE],
        ['negotiations', {}]
    ]);
    const env = { DSP_CONTRACTS_PATH: CONTRACTS, OCM_POLICY_URL: 'http://unused.local' };
    const created = await runNode(FLOW, 'dsp-neg-create', {
        env,
        msg: { payload: { counterparty: 'did:web:consumer.example.org', offerId } },
        globalCtx
    });
    const negId = created.result[0].payload.negotiationId;
    const finalized = await runNode(FLOW, 'dsp-neg-check-permit', {
        env,
        msg: { _negId: negId, _iamOrigPayload: {}, payload: { result: { allow: true, reason: 'permit' } } },
        globalCtx
    });
    return { negId, finalized, negs: globalCtx.get('negotiations') };
}

test('finalized negotiation carries an odrl:Agreement with date + role constraints (analytics contract)', async () => {
    const { negs, negId } = await createThenFinalize('offer:facis:net-grid-hourly:read');
    const neg = negs[negId];
    assert.equal(neg.state, 'FINALIZED');
    assert.ok(neg.agreementId);

    const agr = neg.agreement;
    assert.ok(agr, 'agreement present on the finalized negotiation');
    assert.equal(agr['@type'], 'odrl:Agreement');
    assert.equal(agr['@id'], neg.agreementId);
    assert.equal(agr['odrl:assignee'], 'did:web:consumer.example.org');
    assert.equal(agr['odrl:assigner'], 'did:web:facis.city.example');

    const perm = agr['odrl:permission'][0];
    assert.equal(perm['odrl:target'], 'dataset:facis:net-grid-hourly');
    const constraints = perm['odrl:constraint'];
    const gte = constraints.find((c) => c['odrl:operator'] === 'odrl:gteq' && c['odrl:leftOperand'] === 'odrl:dateTime');
    const lte = constraints.find((c) => c['odrl:operator'] === 'odrl:lteq' && c['odrl:leftOperand'] === 'odrl:dateTime');
    assert.equal(gte['odrl:rightOperand'], '2026-01-01T00:00:00Z');
    assert.equal(lte['odrl:rightOperand'], '2026-07-01T00:00:00Z');
    const role = constraints.find((c) => String(c['odrl:leftOperand']).endsWith('/role'));
    assert.equal(role['odrl:rightOperand'], 'data_analyst');
});

test('the operations contract gives the operator a different (open-ended) date window', async () => {
    const { negs, negId } = await createThenFinalize('offer:facis:net-grid-hourly:operations-recent');
    const neg = negs[negId];
    const constraints = neg.agreement['odrl:permission'][0]['odrl:constraint'];
    const dateConstraints = constraints.filter((c) => c['odrl:leftOperand'] === 'odrl:dateTime');
    assert.equal(JSON.stringify(dateConstraints.map((c) => c['odrl:operator'])), JSON.stringify(['odrl:gteq']));
    assert.equal(dateConstraints[0]['odrl:rightOperand'], '2026-10-01T00:00:00Z');
    const role = constraints.find((c) => String(c['odrl:leftOperand']).endsWith('/role'));
    assert.equal(role['odrl:rightOperand'], 'operator');
});

test('denied negotiation is TERMINATED and carries no agreement', async () => {
    const globalCtx = new Map([['dspCatalogue', CATALOGUE], ['negotiations', {}]]);
    const env = { DSP_CONTRACTS_PATH: CONTRACTS, OCM_POLICY_URL: 'http://unused.local' };
    const created = await runNode(FLOW, 'dsp-neg-create', {
        env,
        msg: { payload: { counterparty: 'did:web:consumer.example.org', offerId: 'offer:facis:net-grid-hourly:read' } },
        globalCtx
    });
    const negId = created.result[0].payload.negotiationId;
    await runNode(FLOW, 'dsp-neg-check-permit', {
        env,
        msg: { _negId: negId, _iamOrigPayload: {}, payload: { result: { allow: false, reason: 'denied by negotiation.permit' } } },
        globalCtx
    });
    const neg = globalCtx.get('negotiations')[negId];
    assert.equal(neg.state, 'TERMINATED');
    assert.equal(neg.agreement, undefined);
});
