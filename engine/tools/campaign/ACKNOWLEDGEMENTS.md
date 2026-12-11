# Acknowledgements of the STEP campaign corpus

The campaign (`scripts/bench campaign`) imports, meshes and solves STEP files that are not part of
this repository. `manifest.tsv` names each one by URL and SHA-256; `fetch.py` downloads them into the
ignored `.corpus/` cache. None of these files is committed or redistributed with Monge3D.

## NIST MBE PMI test cases

The CTC, FTC and STC test cases of the MBE PMI Validation and Conformance Testing Project of the
National Institute of Standards and Technology, from
<https://www.nist.gov/el/systems-integration-division-73400/mbe-pmi-validation-and-conformance-testing/download-free-cad>
(archive `NIST-PMI-STEP-Files.zip`, also listed at
<https://catalog.data.gov/dataset/nist-cad-models-and-step-files-with-pmi>). NIST states that the test
cases, CAD models and STEP files can be used without any restrictions and asks for acknowledgement:
we thank NIST for them. Their use implies no endorsement by NIST.

## FreeCAD parts library

Parts of the FreeCAD parts library, <https://github.com/FreeCAD/FreeCAD-library>, at commit
`f5ca01cdcaa2f69b9295a6382719c2d90628780c`, under the Creative Commons Attribution 3.0 licence
(CC-BY-3.0, <https://creativecommons.org/licenses/by/3.0/>), unmodified. Each file, with the authors
of its commits in that repository:

- Mechanical Parts/Bearings/608ZZ_Ball_Bearing.step, by Normand C, WladIMirG
- Mechanical Parts/Bearings/linear_bearings/LinearSlide-MGN7-12x-Block.step, by k2-mirror
- Mechanical Parts/Chains/Sprocket/ISO 606/Simplex 1¾x1¼/Sprocket ANSI simplex 1¾x1¼ z08.step, by Simone Bignetti
- Mechanical Parts/Coupling/Hirth-joint/Hirth-joint-sample_D20x8_T16x60.step, by Rbgo Web
- Mechanical Parts/Fasteners/Bolt Clearance Hole Cylinders/Metric/Close/M1.6/M1.6CloseMax.step, by Tony Hursh
- Mechanical Parts/Fasteners/Bolts & Screws/Metric/ISO4762 Hexagon socket head cap screws/Screw M4x110 ISO4762 8,8 A2K.step, by Peta-T, WladIMirG
- Mechanical Parts/Mountings/2020_V-slot_Al_extrusion/2020x50_V_slot_profile-Part.step, by hasecilu
- Mechanical Parts/Mountings/KFL08/KFL08.step, by hasecilu
- Mechanical Parts/Mountings/SK08/SK08-SK08.step, by hasecilu
- Mechanical Parts/Profiles EN/DIN1025-2 HE-B-Profiles/HE-B-Profile 100 DIN1025-2 S235JR.step, by Peta-T, WladIMirG
- Mechanical Parts/Profiles EN/EN10058 Flat steel bars/Flat Bar 80x50 EN10058 S235JR.step, by Peta-T, WladIMirG
- Mechanical Parts/Pulleys/GT2Pulley-V2.stp, by rcccort, WladIMirG
- Mechanical Parts/Pulleys/GT2Pulley.stp, by rcccort, WladIMirG
- Mechanical Parts/Wheels/Wheel-RC-1:8-17mm-hex/Wheel-RC-1:8-17mm-hex.step, by Charles Fox
- Mechanical Parts/cable-chain-links/cable-chain-link-25_5x16x12_5mm.step, by obijuan, WladIMirG
- Mechanical Parts/Carpentry iron profile/Perfil_R_5851.step, by disenator
- Electro-pneumatic/Cylinders/PM-16-100-CYLINDER.STEP, by berserkdesign
- Electro-pneumatic/Cylinders/PM-25-80-CYLINDER.STEP, by berserkdesign
- Electro-pneumatic/Fixings/PM-16-AB.STEP, by berserkdesign
- Electrical Parts/Motors/DC motor/Mabuchi-Encoder/DCMotorEncoder.step, by Charles Fox
- Electrical Parts/Motors/Stepper/28BYJ-48/28BYJ-48_4_arms_horn.step, by Charles Fox
- Electrical Parts/Servos/Accesories/servo_rod_100mm.step, by 18turbo, WladIMirG
- Electronics Parts/Heatsinks/heat-sink-19x19x5mm.step, by berserkdesign, hasecilu
- Industrial Design/Hinge/Rustic hinge/Hinge_200.step, by BERSERK
- Industrial Design/Hand tools/Measuring tools/Digital_caliper/Digital_caliper.step, by hasecilu
- Industrial Design/Locks/cabinet_lock_40x42mm.step, by BERSERK
- Industrial Design/Connectors/Ironsmith Parts/Footer_Type_U_L70.step, by BERSERK
- Pipes and tubes/DN15_FIG_130.step, by BERSERK
- Pipes and tubes/DN15_Stamped_Flange.step, by BERSERK
- Pipes and tubes/PVC Tee 32mm.step, by BERSERK
- HVAC/Pipes/Conections/Round_bend_reduction.step, by Francisco-Rosa, WladIMirG
- Generic objects/lego_brick.step, by Nicolas Guarin-Zapata, WladIMirG
- Generic objects/oven-aluminum-plate.step, by fran6t, WladIMirG

## ABC dataset

A sample of 100 models of the first STEP chunk (`abc_0000_step_v00`) of the ABC dataset, Koch et al.,
"ABC: A Big CAD Model Dataset For Geometric Deep Learning", CVPR 2019,
<https://deep-geometry.github.io/abc-dataset/>. The copyright of the models is owned by their
creators, under the Onshape Terms of Use (section 1.g.ii,
<https://www.onshape.com/legal/terms-of-use#your_content>). They are used for internal testing only
and never redistributed; the manifest records only their ids and SHA-256. The sample is deterministic:
100 surface counts spaced geometrically from 20 to 4000, each taking the nearest model of the chunk's
statistics (`abc_0000_stat_v00`) not taken yet.

## Other sources the campaign reads

`.corpus/generated/` (the parts `step-parts` makes at each run, Monge3D contributors) and `local-step/` (private files) are read when
present and are never committed; the campaign report gives only aggregate numbers for `local-step/`.
