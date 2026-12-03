/**
 * The library's Nitro binding: the classes Nitrogen generates for the {@code SurfaceRegistry} spec and
 * their implementation. The engine reaches them through JNI by class name, so they stay public in
 * bytecode; they are not API. Generated files cannot be annotated one by one, so the restriction
 * is declared for the package.
 */
@RestrictTo(RestrictTo.Scope.LIBRARY)
package com.margelo.nitro.brownfield;

import androidx.annotation.RestrictTo;
