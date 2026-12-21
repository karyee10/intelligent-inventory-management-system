"""Tests for clean_choices in app/actions.py."""

from app.assistant import answered_question, build_contents
from app.actions import MAX_CHOICES, ActionNotPossible, choices_for_question, clean_choices, user_named


def test_supplier_names_pass_through_unchanged():
    names = ["Borneo Food Wholesalers Sdn Bhd", "Sunrise Distributors Sdn Bhd"]
    assert clean_choices(names) == names


def test_repeats_differing_only_in_case_or_spacing_appear_once():
    assert clean_choices(["Yes", "yes", "  YES ", "No"]) == ["Yes", "No"]


def test_blanks_non_text_and_paragraphs_are_dropped():
    assert clean_choices(["", "   ", None, 42, "x" * 200, "Beverages", "Snacks"]) == ["Beverages", "Snacks"]


def test_a_single_option_is_not_a_choice():
    assert clean_choices(["Borneo Food Wholesalers Sdn Bhd"]) == []
    assert clean_choices(["Yes", "yes"]) == []


def test_a_long_list_is_cut_to_the_limit():
    many = [f"Supplier {n}" for n in range(20)]
    assert clean_choices(many) == many[:MAX_CHOICES]


def test_anything_that_is_not_a_list_offers_nothing():
    assert clean_choices("Yes, No") == []
    assert clean_choices(None) == []
    assert clean_choices({"a": "Yes"}) == []


def test_a_backend_question_carries_its_cleaned_options():
    problem = ActionNotPossible("Who supplies Lohanguo?", choices=["Borneo", "Sunrise", "borneo"])
    assert str(problem) == "Who supplies Lohanguo?"
    assert problem.choices == ["Borneo", "Sunrise"]
    assert ActionNotPossible("How many units?").choices == []


SUPPLIERS = ["Ace Distributors", "Borneo Food Wholesalers Sdn Bhd", "Sunrise Distributors Sdn Bhd"]


def test_a_supplier_question_keeps_its_supplier_options():
    assert choices_for_question("Which supplier provides Lohanguo?", SUPPLIERS, [], "create Lohanguo") == SUPPLIERS


def test_a_price_question_offers_no_buttons_whatever_the_model_sent():
    history = [{"role": "assistant", "text": "Which supplier?", "choices": SUPPLIERS}]
    assert choices_for_question("What is the cost price for Lohanguo in ringgit?", SUPPLIERS, history, "x") == []
    for question in ["How many tins arrived?", "What is the expiry date?", "When will it arrive?", "What is the lead time?"]:
        assert choices_for_question(question, ["Yes", "No"], [], "x") == [], question


def test_options_just_answered_are_not_offered_again():
    history = [
        {"role": "user", "text": "create Lohanguo under beverages"},
        {"role": "assistant", "text": "Which supplier provides Lohanguo?", "choices": SUPPLIERS},
    ]
    assert choices_for_question("Anything else to set?", SUPPLIERS, history, "Sunrise Distributors Sdn Bhd") == []


def test_a_new_set_of_options_after_an_answer_is_still_offered():
    history = [{"role": "assistant", "text": "Which supplier?", "choices": SUPPLIERS}]
    assert choices_for_question("Which category?", ["Beverages", "Snacks"], history, "Ace Distributors") == [
        "Beverages",
        "Snacks",
    ]


def test_the_same_options_can_be_offered_again_if_none_was_picked():
    history = [{"role": "assistant", "text": "Which supplier?", "choices": SUPPLIERS}]
    assert choices_for_question("Which supplier did you mean?", SUPPLIERS, history, "the blue one") == SUPPLIERS


def test_a_supplier_counts_only_when_the_user_named_it():
    said = "create a new product called Lohanguo under beverages"
    assert not user_named("Ace Distributors", said)
    assert user_named("Beverages", said)


def test_a_distinctive_word_is_enough_to_name_a_supplier():
    assert user_named("Sunrise Distributors Sdn Bhd", "add lohanguo from sunrise please")
    assert user_named("Sunrise Distributors Sdn Bhd", "Sunrise Distributors Sdn Bhd")


def test_common_company_words_and_word_fragments_do_not_count():
    assert not user_named("Malaya FMCG Trading", "the trading company I use")
    assert not user_named("Ace Distributors", "put it in the usual place")


ASKED = [
    {"role": "user", "text": "create Lohanguo under beverages"},
    {"role": "assistant", "text": "Who supplies Lohanguo?", "choices": SUPPLIERS},
]


def test_a_clicked_option_is_linked_to_the_question_it_answers():
    assert answered_question(ASKED, "Sunrise Distributors Sdn Bhd") == "Who supplies Lohanguo?"
    assert answered_question(ASKED, "  sunrise distributors  sdn bhd ") == "Who supplies Lohanguo?"


def test_anything_else_is_not_treated_as_an_answer():
    assert answered_question(ASKED, "actually, how much sugar do I have?") is None
    assert answered_question([{"role": "assistant", "text": "Hi", "choices": []}], "Yes") is None


def test_the_prompt_tells_the_model_what_the_click_answered():
    contents = build_contents(ASKED, {"today": "13 Sep 2026"}, "Sunrise Distributors Sdn Bhd")
    earlier_question = contents[1].parts[0].text
    final = contents[-1].parts[0].text
    assert "Options offered as buttons: Ace Distributors;" in earlier_question
    assert 'your last question, "Who supplies Lohanguo?"' in final
