/**
 * Besar (magnitude) vektor percepatan 3 sumbu: |a| = √(x² + y² + z²).
 * Ini fitur paling dasar di pipeline edge: HP yang diam di meja
 * menghasilkan |a| ≈ 9,81 m/s² (gravitasi bumi), apa pun posisinya.
 */
export function magnitude(x: number, y: number, z: number): number {
  return Math.sqrt(x * x + y * y + z * z);
}
