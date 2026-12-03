class LabelMatcherFixed {
    int count(String[] labels) {
        var pattern = java.util.regex.Pattern.compile("[a-z]+");
        int matches = 0;
        for (String label : labels) {
            if (pattern.matcher(label).matches()) {
                matches++;
            }
        }
        return matches;
    }
}
