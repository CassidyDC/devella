/**
 * Starter Templates
 * @file Render the starter theme and plugin files, named in the namespace or function-prefix style.
 */

import { phpString } from "./php.js";

/**
 * @typedef {object} StarterOptions Values a starter is rendered from.
 * @property {string} name Display name for the theme or plugin header.
 * @property {string} slug Directory slug, also used as the text domain.
 * @property {string} [namespace] PHP namespace, when the namespace style is selected.
 * @property {string} [prefix] Function prefix ending in an underscore, when the function style is selected.
 * @property {string} requiresWordPress Major and minor WordPress version for `Requires at least`.
 * @property {string} requiresPhp PHP version for `Requires PHP`.
 */

/** Version written into new starter headers. */
const starterVersion = "0.1.0";

/**
 * Keep a value from closing the comment block it is written into.
 *
 * @param {string} value Header value.
 * @returns {string} The value with comment terminators broken up.
 */
const headerValue = (value) => value.replaceAll("*/", "* /");

/**
 * Convert a slug to the `@package` style WordPress uses, such as `My_Theme`.
 *
 * @param {string} slug Directory slug.
 * @returns {string} Capitalized words joined by underscores.
 */
const packageName = (slug) =>
  slug
    .split("-")
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join("_");

/**
 * Render the PHP that declares a function and hooks it to an action, in the selected naming style.
 *
 * @param {StarterOptions} options Naming style and text domain.
 * @param {{name: string, hook: string, summary: string, body: string}} definition Function name without its prefix, action, docblock summary, and body.
 * @returns {string} Namespace declaration or nothing, the ABSPATH guard, and the hooked function.
 */
function hookedFunction({ namespace, prefix }, { name, hook, summary, body }) {
  const declaration = namespace ? `namespace ${namespace};\n\n` : "";
  const functionName = namespace ? name : `${prefix}${name}`;
  const callback = namespace ? `__NAMESPACE__ . ${phpString(`\\${name}`)}` : phpString(functionName);

  return `${declaration}defined( 'ABSPATH' ) || exit;

/**
 * ${summary}
 *
 * @return void
 */
function ${functionName}() {
${body}
}
add_action( ${phpString(hook)}, ${callback} );
`;
}

/**
 * Render a theme's `style.css`, whose header makes WordPress recognize the theme.
 *
 * @param {StarterOptions} options Theme name, slug, and version requirements.
 * @returns {string} Stylesheet with the theme header.
 */
export function renderThemeStyle({ name, slug, requiresWordPress, requiresPhp }) {
  return `/*
Theme Name: ${headerValue(name)}
Text Domain: ${slug}
Version: ${starterVersion}
Requires at least: ${requiresWordPress}
Requires PHP: ${requiresPhp}
*/
`;
}

/**
 * Render a classic theme's `index.php`, a complete page that lists the queried posts.
 *
 * @param {StarterOptions} options Theme slug used as the text domain.
 * @returns {string} PHP template source.
 */
export function renderThemeIndex({ slug }) {
  return `<?php
/**
 * The main template file.
 *
 * @package ${packageName(slug)}
 */

?>
<!DOCTYPE html>
<html <?php language_attributes(); ?>>
<head>
	<meta charset="<?php bloginfo( 'charset' ); ?>">
	<meta name="viewport" content="width=device-width, initial-scale=1">
	<?php wp_head(); ?>
</head>
<body <?php body_class(); ?>>
<?php wp_body_open(); ?>
<main>
	<?php
	if ( have_posts() ) {
		while ( have_posts() ) {
			the_post();
			the_title( '<h1>', '</h1>' );
			the_content();
		}
	} else {
		echo '<p>' . esc_html__( 'Nothing found.', ${phpString(slug)} ) . '</p>';
	}
	?>
</main>
<?php wp_footer(); ?>
</body>
</html>
`;
}

/**
 * Render a theme's `functions.php`, which enqueues the theme stylesheet.
 *
 * @param {StarterOptions} options Theme slug and naming style.
 * @returns {string} PHP source.
 */
export function renderThemeFunctions(options) {
  return `<?php
/**
 * Theme functions and definitions.
 *
 * @package ${packageName(options.slug)}
 */

${hookedFunction(options, {
  name: "enqueue_assets",
  hook: "wp_enqueue_scripts",
  summary: "Enqueue the theme stylesheet.",
  body: `\twp_enqueue_style( ${phpString(options.slug)}, get_stylesheet_uri(), array(), wp_get_theme()->get( 'Version' ) );`,
})}`;
}

/**
 * Render a plugin's main file, whose header makes WordPress recognize the plugin.
 *
 * @param {StarterOptions} options Plugin name, slug, naming style, and version requirements.
 * @returns {string} PHP source.
 */
export function renderPlugin(options) {
  const { name, slug, requiresWordPress, requiresPhp } = options;

  return `<?php
/**
 * Plugin Name:       ${headerValue(name)}
 * Version:           ${starterVersion}
 * Requires at least: ${requiresWordPress}
 * Requires PHP:      ${requiresPhp}
 * Text Domain:       ${slug}
 *
 * @package ${packageName(slug)}
 */

${hookedFunction(options, {
  name: "init",
  hook: "init",
  summary: "Set up the plugin once WordPress has loaded.",
  body: "\t// Add the plugin's features here.",
})}`;
}
