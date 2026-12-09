# Embed a published form

1. Open the form editor and find **Allowed embed sites**. Enter each site’s origin on its own line, including the scheme and any non-default port. For example, enter `https://www.example.org` or `https://portal.example.org:8443`. Leave the list blank to allow embedding on any HTTP or HTTPS site.
2. Publish the form, open its details, and select **Share** and then **Embed**.
3. Select **Inline**, **Popup**, or **Side panel**. Copy the generated code and paste it into your website’s HTML.

```html
<script src="https://forms.example.org/embed.js" async></script>
<wrongform-form
  src="https://forms.example.org/f/demo/equipment"
  mode="inline"
  title="Equipment request"
  lang="en"
></wrongform-form>
```

Load `embed.js` once per page, even when embedding multiple forms. Set `label` to customize the button text for popup or side-panel embeds. An attribute such as `prefill-department="Design"` follows the form’s URL prefill policy.

If the host site uses a Content Security Policy, allow the WrongForm installation’s origin in `script-src` and the form’s origin in `frame-src`. Changes to allowed embed sites take effect when you publish the form again.
