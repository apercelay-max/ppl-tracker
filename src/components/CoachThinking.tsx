import React from 'react';

// Les trois phrases se relaient au chronomètre (CSS) : le serveur répond d'un bloc et ne dit pas où
// il en est. Elles décrivent donc ce qu'on envoie et attend, pas une progression mesurée.
const STEPS = {
  question: [
    ['Je relis tes séances', 'les 10 dernières semaines'],
    ['Je compare tes charges', 'exercice par exercice'],
    ['J’écris ta réponse', 'encore un instant'],
  ],
  bilan: [
    ['Je relis tes séances', 'les 10 dernières semaines'],
    ['Je cherche quoi améliorer', 'muscle par muscle'],
    ['J’écris ton bilan', 'encore un instant'],
  ],
};

export const CoachThinking: React.FC<{ kind: keyof typeof STEPS }> = ({ kind }) => (
  <div className="coach-think" role="status" aria-label="Le coach réfléchit">
    <div className="coach-think-orb" aria-hidden="true">
      <span className="coach-think-halo" />
      <span className="coach-think-wave" />
      <span className="coach-think-wave" />
      <span className="coach-think-ring" />
      <span className="coach-think-core">
        <svg width="62" height="40" viewBox="0 0 62 40" fill="currentColor">
          <rect x="4" y="18" width="54" height="4" rx="2" /><rect x="9" y="7" width="7" height="26" rx="3" />
          <rect x="18" y="11" width="5" height="18" rx="2.5" /><rect x="39" y="11" width="5" height="18" rx="2.5" />
          <rect x="46" y="7" width="7" height="26" rx="3" />
        </svg>
      </span>
    </div>
    <div className="coach-think-steps" aria-hidden="true">
      {STEPS[kind].map(([title, detail]) => (
        <div key={title}>
          <p>{title}</p>
          <small>{detail}</small>
        </div>
      ))}
    </div>
    <div className="coach-think-answer" aria-hidden="true"><i /><i /><i /></div>
  </div>
);
