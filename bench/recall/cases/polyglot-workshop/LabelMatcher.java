class LabelMatcher {
    int count(String[] labels) {
        int matches = 0;
        for (String label : labels) {
            if (java.util.regex.Pattern.compile("[a-z]+").matcher(label).matches()) {
                matches++;
            }
        }
        return matches;
    }
}
