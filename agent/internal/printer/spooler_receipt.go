package printer

import (
	"github.com/yaseir-agent/agent/internal/config"
)

// deviceGeometryProfile derives both axes only from an actual device context.
func deviceGeometryProfile(physicalW, physicalH, printableW, printableH, dpiX, dpiY, offsetX, offsetY int) (config.GeometryProfile, error) {
	if _, _, _, _, err := pdfPrintableDestination(72, 72, physicalW, physicalH, printableW, printableH, dpiX, dpiY, offsetX, offsetY); err != nil {
		return config.GeometryProfile{}, err
	}
	paperW, paperH := float64(physicalW)*25.4/float64(dpiX), float64(physicalH)*25.4/float64(dpiY)
	profile := config.GeometryProfile{PrintableWidthDots: printableW, PrintableHeightDots: &printableH,
		DPIX: &dpiX, DPIY: &dpiY, PaperWidthMM: &paperW, PaperHeightMM: &paperH, OffsetXDots: &offsetX, OffsetYDots: &offsetY}
	if err := ValidateGeometryProfile(profile); err != nil {
		return config.GeometryProfile{}, err
	}
	return profile, nil
}
