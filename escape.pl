while (<>) {
  s|</script>|<\\/script>|g;
  s|import\.meta\.url|location.href|g;
  s|^export function|function|;
  s|^export const|const|;
  next if /^export default/;
  print;
}
