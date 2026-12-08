# ADR 0949 — Doğrulanan yanıt bölümlerini etkinleştirme

Durum: Kabul edildi

## Bağlam

Yanıtların özel kopyası ve gelen kimlik başvuruları doğrulanmıştır. Geçişte erişim izinleri ve veri koruma tetikleyicileri aynı davranışı sürdürmelidir.

## Karar

Operatör kısa işlemle aylık kopyayı etkin ada geçirir. Önceki gelen başvurular kaldırılmadan önce karşılık gelen kimlik dizini kısıtları yeniden denetlenir. Yanıt kimliği sabit kalır. Deyim düzeyinde eşleme ay değiştiren satırın başvurularını korur. Revizyon ve anonimleştirme etkin tabloda çalışır. Önceki özel kopya aynı işlemde güncellenir.

## Sonuçlar

Eşzamanlı kilit, tanınmayan ilişki veya tutarsız kopya geçişi durdurur. Önceki kopya ve yanıt verileri saklanır. Geçiş tekrar çalıştırılabilir.
