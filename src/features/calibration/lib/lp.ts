// A small two-phase simplex solver. All decision variables are non-negative.
// The calibration model represents signed tangential forces as pairs a,b >= 0.

export type ConstraintOp = '<=' | '=' | '>=';

export interface LinearConstraint {
  coeffs: number[];
  op: ConstraintOp;
  rhs: number;
}

export interface LinearProblem {
  variableCount: number;
  maximize: number[];
  constraints: LinearConstraint[];
}

export interface LinearResult {
  feasible: boolean;
  status: 'optimal' | 'infeasible' | 'unbounded' | 'invalid';
  optimum: number | null;
  x: number[];
}

type VariableKind = 'original' | 'slack' | 'surplus' | 'artificial';

const EPS = 1e-9;
const FEASIBILITY_EPS = 1e-7;

interface BuiltTableau {
  tableau: number[][];
  basis: number[];
  kinds: VariableKind[];
  rhsColumn: number;
}

function normalizeConstraints(problem: LinearProblem): LinearConstraint[] {
  return problem.constraints.map(raw => {
    let coeffs = [...raw.coeffs];
    let { op, rhs } = raw;
    if (!Number.isFinite(rhs) || coeffs.some(value => !Number.isFinite(value))) {
      throw new Error('线性规划包含非有限数值');
    }
    if (rhs < -EPS) {
      coeffs = coeffs.map(value => -value);
      rhs = -rhs;
      op = op === '=' ? '=' : op === '<=' ? '>=' : '<=';
    }
    if (Math.abs(rhs) < EPS) rhs = 0;
    return { coeffs, op, rhs };
  });
}

function buildTableau(problem: LinearProblem): BuiltTableau {
  const constraints = normalizeConstraints(problem);
  let columnCount = problem.variableCount;
  const kinds: VariableKind[] = Array.from({ length: columnCount }, () => 'original');

  for (const constraint of constraints) {
    if (constraint.op === '<=') {
      columnCount += 1;
      kinds.push('slack');
    } else if (constraint.op === '>=') {
      columnCount += 2;
      kinds.push('surplus', 'artificial');
    } else {
      columnCount += 1;
      kinds.push('artificial');
    }
  }

  const rhsColumn = columnCount;
  const width = columnCount + 1;
  const tableau: number[][] = [];
  const basis: number[] = [];
  let nextColumn = problem.variableCount;

  for (const constraint of constraints) {
    const row = new Array<number>(width).fill(0);
    constraint.coeffs.forEach((value, index) => { row[index] = value; });
    row[rhsColumn] = Math.max(0, constraint.rhs);

    if (constraint.op === '<=') {
      const slack = nextColumn++;
      row[slack] = 1;
      basis.push(slack);
    } else if (constraint.op === '>=') {
      const surplus = nextColumn++;
      const artificial = nextColumn++;
      row[surplus] = -1;
      row[artificial] = 1;
      basis.push(artificial);
    } else {
      const artificial = nextColumn++;
      row[artificial] = 1;
      basis.push(artificial);
    }
    tableau.push(row);
  }

  const objective = new Array<number>(width).fill(0);
  tableau.push(objective);
  return { tableau, basis, kinds, rhsColumn };
}

function pivot(tableau: number[][], basis: number[], leave: number, enter: number, rhsColumn: number) {
  const pivotValue = tableau[leave][enter];
  const width = tableau[leave].length;
  for (let j = 0; j < width; j += 1) tableau[leave][j] /= pivotValue;
  tableau[leave][enter] = 1;

  for (let r = 0; r < tableau.length; r += 1) {
    if (r === leave) continue;
    const factor = tableau[r][enter];
    if (Math.abs(factor) < EPS) {
      tableau[r][enter] = 0;
      continue;
    }
    for (let j = 0; j < width; j += 1) {
      tableau[r][j] -= factor * tableau[leave][j];
    }
    tableau[r][enter] = 0;
  }
  basis[leave] = enter;
  tableau[leave][enter] = 1;
  tableau.forEach(row => { row[enter] = Object.is(row[enter], -0) ? 0 : row[enter]; });
  tableau[leave][rhsColumn] = Math.abs(tableau[leave][rhsColumn]) < EPS ? 0 : tableau[leave][rhsColumn];
}

function simplex(tableau: number[][], basis: number[], kinds: VariableKind[], rhsColumn: number, allowArtificial = false): 'optimal' | 'unbounded' {
  const objectiveRow = tableau.length - 1;
  for (let iteration = 0; iteration < 500; iteration += 1) {
    let enter = -1;
    for (let column = 0; column < rhsColumn; column += 1) {
      if (!allowArtificial && kinds[column] === 'artificial') continue;
      if (tableau[objectiveRow][column] < -EPS) {
        enter = column;
        break; // Bland: smallest eligible column.
      }
    }
    if (enter === -1) return 'optimal';

    let leave = -1;
    let bestRatio = Number.POSITIVE_INFINITY;
    for (let row = 0; row < basis.length; row += 1) {
      const coefficient = tableau[row][enter];
      if (coefficient <= EPS) continue;
      const ratio = tableau[row][rhsColumn] / coefficient;
      if (ratio < -EPS) continue;
      const candidateRatio = Math.max(0, ratio);
      const currentBasis = leave === -1 ? Number.POSITIVE_INFINITY : basis[leave];
      if (candidateRatio < bestRatio - 1e-10
        || (Math.abs(candidateRatio - bestRatio) <= 1e-10 && basis[row] < currentBasis)) {
        bestRatio = candidateRatio;
        leave = row;
      }
    }
    if (leave === -1) return 'unbounded';
    pivot(tableau, basis, leave, enter, rhsColumn);
  }
  // The calibration problems are tiny and well conditioned. Treat runaway as invalid.
  return 'unbounded';
}

function readSolution(built: BuiltTableau, originalCount: number): number[] {
  const x = new Array<number>(originalCount).fill(0);
  built.basis.forEach((column, row) => {
    if (column < originalCount) {
      const value = built.tableau[row][built.rhsColumn];
      x[column] = Math.max(0, Math.abs(value) < FEASIBILITY_EPS ? 0 : value);
    }
  });
  return x;
}

export function solveLinear(problem: LinearProblem): LinearResult {
  if (problem.maximize.length !== problem.variableCount) {
    return { feasible: false, status: 'invalid', optimum: null, x: [] };
  }
  let built: BuiltTableau;
  try {
    built = buildTableau(problem);
  } catch {
    return { feasible: false, status: 'invalid', optimum: null, x: [] };
  }
  const { tableau, basis, kinds, rhsColumn } = built;
  const objectiveRow = tableau.length - 1;

  // Phase I: maximize -sum(artificial variables).
  kinds.forEach((kind, column) => {
    if (kind === 'artificial') tableau[objectiveRow][column] = 1; // z + sum(a) = 0
  });
  const phaseOneCost = (column: number) => kinds[column] === 'artificial' ? -1 : 0;
  basis.forEach((basicColumn, row) => {
    const cost = phaseOneCost(basicColumn);
    if (cost !== 0) {
      for (let j = 0; j <= rhsColumn; j += 1) {
        tableau[objectiveRow][j] += cost * tableau[row][j];
      }
    }
  });

  const phaseOneStatus = simplex(tableau, basis, kinds, rhsColumn, false);
  if (phaseOneStatus === 'unbounded') {
    return { feasible: false, status: 'infeasible', optimum: null, x: [] };
  }
  const artificialResidual = -tableau[objectiveRow][rhsColumn];
  if (artificialResidual > 1e-6) {
    return { feasible: false, status: 'infeasible', optimum: null, x: [] };
  }

  // An artificial may remain basic at zero due to degeneracy. Pivot it out so
  // phase II cannot let that artificial become positive again.
  for (let row = 0; row < basis.length; row += 1) {
    if (kinds[basis[row]] !== 'artificial') continue;
    if (tableau[row][rhsColumn] > 1e-6) {
      return { feasible: false, status: 'infeasible', optimum: null, x: [] };
    }
    tableau[row][rhsColumn] = 0;
    let exchangeColumn = -1;
    for (let column = 0; column < rhsColumn; column += 1) {
      if (kinds[column] === 'artificial') continue;
      if (Math.abs(tableau[row][column]) > 1e-10) {
        exchangeColumn = column;
        break;
      }
    }
    if (exchangeColumn !== -1) {
      pivot(tableau, basis, row, exchangeColumn, rhsColumn);
    }
  }

  // Phase II: supplied maximization objective.
  for (let j = 0; j <= rhsColumn; j += 1) tableau[objectiveRow][j] = 0;
  problem.maximize.forEach((coefficient, column) => {
    tableau[objectiveRow][column] = -coefficient; // z - c x = 0
  });
  basis.forEach((basicColumn, row) => {
    const cost = basicColumn < problem.variableCount ? problem.maximize[basicColumn] : 0;
    if (Math.abs(cost) > EPS) {
      for (let j = 0; j <= rhsColumn; j += 1) {
        tableau[objectiveRow][j] += cost * tableau[row][j];
      }
    }
  });

  const status = simplex(tableau, basis, kinds, rhsColumn, false);
  const x = readSolution(built, problem.variableCount);
  if (status === 'unbounded') {
    return { feasible: true, status: 'unbounded', optimum: Number.POSITIVE_INFINITY, x };
  }
  return { feasible: true, status: 'optimal', optimum: tableau[objectiveRow][rhsColumn], x };
}

export function isFeasible(problem: Omit<LinearProblem, 'maximize'> & { maximize?: number[] }): boolean {
  return solveLinear({
    variableCount: problem.variableCount,
    constraints: problem.constraints,
    maximize: problem.maximize ?? new Array(problem.variableCount).fill(0),
  }).feasible;
}
